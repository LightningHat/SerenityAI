"""Tests for modes, voice calibration, spoken replies, the check-in and demo doctors.

Needs a PostgreSQL database in DATABASE_URL. Groq is replaced with fakes, so no key
is used and nothing leaves the machine:

    python backend/test_session_flows.py
"""
import asyncio
import io
import os
import sys
import uuid
from pathlib import Path
from unittest.mock import patch

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))
os.environ["GROQ_API_KEY"] = ""

import httpx
import numpy as np
import soundfile as sf
from PIL import Image
from sqlalchemy import func, select

import backend.app.models  # Register all models
from backend.app.core.config import settings
from backend.app.db.session import AsyncSessionLocal, engine, init_db
from backend.app.main import app
from backend.app.ml import face_model
from backend.app.models.assessment import Assessment, AssessmentPhoto, FaceBaseline, VoiceBaseline
from backend.app.models.wellbeing import WellbeingEntry
from backend.app.services import assessment_service as flow
from backend.app.services.emotion_service import emotion_service, to_reading
from backend.app.services.llm_service import llm_service
from backend.app.services.memory_service import memory_service
from backend.app.services.speech_service import MAX_TTS_CHARS, speech_service, split_for_speech


def fake_speech(seconds: float = 4.0, loudness: float = 0.1, pitch: float = 140.0) -> bytes:
    """A buzzing, syllable-like tone: enough for the real feature code to run on."""
    t = np.arange(int(16000 * seconds)) / 16000
    f0 = pitch * (1 + 0.08 * np.sin(2 * np.pi * 0.7 * t))
    phase = 2 * np.pi * np.cumsum(f0) / 16000
    voice = sum(np.sin(k * phase) / k for k in range(1, 12))
    audio = loudness * voice / np.abs(voice).max() * (0.55 + 0.45 * np.sin(2 * np.pi * 3.5 * t))
    return to_wav(audio)


def to_wav(audio: np.ndarray) -> bytes:
    buffer = io.BytesIO()
    sf.write(buffer, audio.astype(np.float32), 16000, format="WAV", subtype="PCM_16")
    return buffer.getvalue()


def wav(data: bytes) -> dict:
    return {"audio_file": ("turn.wav", data, "audio/wav")}


def jpeg(size=(224, 224), kind="JPEG") -> bytes:
    buffer = io.BytesIO()
    Image.effect_noise(size, 60).convert("RGB").save(buffer, kind)
    return buffer.getvalue()


def with_face(audio: bytes, face: bytes, content_type: str = "image/jpeg") -> dict:
    return {**wav(audio), "face_snapshot": ("face.jpg", face, content_type)}


async def new_user(client, name="Asha") -> dict:
    r = await client.post("/api/auth/register", json={
        "name": name, "email": f"{uuid.uuid4().hex}@example.com", "password": "SecurePassword123!",
    })
    assert r.status_code == 201, r.text
    assert r.json()["user"]["preferences"]["preferred_mode"] == "hybrid"
    assert r.json()["user"]["preferences"]["voice_analysis_enabled"] is False
    return {"Authorization": f"Bearer {r.json()['access_token']}", "_id": r.json()["user"]["id"]}


def auth(user):
    return {"Authorization": user["Authorization"]}


async def count(model, user) -> int:
    async with AsyncSessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(model).where(model.user_id == user["_id"]))).scalar_one()


def test_scale_parsing():
    cases = {
        "Not at all.": 0, "never really": 0, "Several days, I think": 1, "a few days": 1,
        "More than half the days": 2, "most days": 2, "nearly every day": 3, "Every day.": 3, "all the time": 3,
        "not every day": None, "yeah, a bit": None, "several days, no, nearly every day": None, "": None,
        "I'm not always worried": None,
    }
    for text, expected in cases.items():
        assert flow.parse_scale(text) == expected, (text, flow.parse_scale(text), expected)


def test_scoring():
    def report(values):
        steps = ["nervous", "worry", "low", "interest"]
        return flow.build_report([
            {"step": s, "question": s, "answer": "", "value": v, "emotion": "angry", "confidence": 0.9}
            for s, v in zip(steps, values)
        ], None)
    assert [flow.band_for(s) for s in (0, 2, 3, 5, 6, 8, 9, 12)] == [
        "minimal", "minimal", "mild", "mild", "moderate", "moderate", "severe", "severe"]
    r = report([2, 1, 0, 0])
    assert (r["score"], r["band"], r["focus"]) == (3, "mild", ["anxiety"])
    r = report([3, 3, 3, 3])
    assert (r["score"], r["focus"]) == (12, ["anxiety", "low_mood"]) and any("14416" in s for s in r["next_steps"])
    # Four angry readings must not move the score.
    assert report([0, 0, 0, 0])["score"] == 0


def test_speech_splitting():
    text = "**Hello** there. " + "word " * 90 + "end. [sigh] Bye!"
    chunks = split_for_speech(text)
    assert all(0 < len(c) <= MAX_TTS_CHARS for c in chunks)
    assert " ".join(chunks).split() == text.replace("*", "").replace("[", "").replace("]", "").split()
    assert split_for_speech("  ") == []


def test_unclear_cutoff():
    assert to_reading({"sad": 0.59, "angry": 0.41}).emotion == "unclear"
    assert to_reading({"sad": 0.61, "angry": 0.39}).emotion == "sad"
    assert to_reading({"sad": 0.59, "angry": 0.41}).leaning == "sad"
    assert to_reading({"sad": 0.61, "angry": 0.39}).leaning is None, "already named, so no 'maybe'"
    assert to_reading({"sad": 0.39, "angry": 0.31, "happy": 0.3}).leaning is None


def test_face_fusion():
    voice = {"angry": 0.1, "fearful": 0.1, "happy": 0.1, "neutral": 0.1, "sad": 0.6}
    agrees = {"angry": 0.0, "fearful": 0.0, "happy": 0.0, "neutral": 0.0, "sad": 1.0}
    disagrees = {**agrees, "sad": 0.0, "happy": 1.0}
    assert to_reading(face_model.combine(voice, agrees)).emotion == "sad"
    assert to_reading(face_model.combine(voice, disagrees)).emotion == "unclear"
    # Someone whose resting face already scores "sad" is not called sad for it.
    resting = {"angry": 0.0, "fearful": 0.0, "happy": 0.0, "neutral": 1.0, "sad": 2.0}
    assert face_model.face_probabilities(resting, resting)["sad"] < face_model.face_probabilities(resting, None)["sad"]


def test_live_expression_at_rest():
    # A resting face that the network calls angry must still read as neutral on screen.
    resting = {"angry": 1.75, "fearful": -0.25, "happy": -0.03, "neutral": 0.55, "sad": 0.57}
    at_rest = face_model.live_probabilities(resting, resting)
    assert max(at_rest, key=at_rest.get) == "neutral"
    smiling = face_model.live_probabilities({**resting, "happy": 5.0}, resting)
    assert smiling["happy"] > 0.7


async def check_modes_and_calibration(client):
    user = await new_user(client)
    h = auth(user)
    r = await client.patch("/api/users/preferences", json={"preferred_mode": "voice"}, headers=h)
    assert r.status_code == 400, "voice mode must need consent"
    r = await client.patch("/api/users/preferences", json={"preferred_mode": "karaoke"}, headers=h)
    assert r.status_code == 422
    r = await client.put("/api/users/voice-baseline", files=wav(fake_speech()), headers=h)
    assert r.status_code == 403, "calibration must need consent"
    r = await client.patch("/api/users/preferences", json={"preferred_mode": "video", "voice_analysis_enabled": True}, headers=h)
    assert r.status_code == 200 and r.json()["preferred_mode"] == "video"

    assert (await client.get("/api/users/voice-baseline", headers=h)).json() == {"calibrated": False, "face_calibrated": False}
    r = await client.put("/api/users/voice-baseline", files=wav(to_wav(np.zeros(48000))), headers=h)
    assert r.status_code == 422, "silence cannot calibrate"
    for _ in range(2):  # the second time replaces the first
        r = await client.put("/api/users/voice-baseline", files=wav(fake_speech()), headers=h)
        assert r.status_code == 200, r.text
    assert (await client.get("/api/users/voice-baseline", headers=h)).json() == {"calibrated": True, "face_calibrated": False}
    r = await client.put("/api/users/voice-baseline", files=with_face(fake_speech(), jpeg()), headers=h)
    assert r.json() == {"calibrated": True, "face_calibrated": True}, "the real face model should run"

    r = await client.patch("/api/users/preferences", json={"voice_analysis_enabled": False}, headers=h)
    assert r.json()["preferred_mode"] == "text", "withdrawing consent switches to text"
    assert await count(VoiceBaseline, user) == 0, "withdrawing consent removes the voice measurements"
    assert await count(FaceBaseline, user) == 0, "and the face measurements"


async def voice_user(client):
    user = await new_user(client)
    await client.patch("/api/users/preferences", json={"preferred_mode": "voice", "voice_analysis_enabled": True}, headers=auth(user))
    r = await client.put("/api/users/voice-baseline", files=wav(fake_speech()), headers=auth(user))
    assert r.status_code == 200, r.text
    return user


async def check_voice_turn(client):
    user = await voice_user(client)
    h = auth(user)
    conv = (await client.post("/api/conversations", json={}, headers=h)).json()["id"]
    url = f"/api/conversations/{conv}/voice"

    # No transcript: say so instead of inventing a message.
    assert (await client.post(url, files=wav(fake_speech()), headers=h)).status_code == 422

    with patch.object(speech_service, "transcribe_audio", return_value="It has been a long week."):
        # The real local model runs here.
        r = await client.post(url, files=wav(fake_speech(9, 0.3, 200)), headers=h)
        assert r.status_code == 200, r.text
        probabilities = r.json()["user_message"]["emotion_analysis"]["probabilities_json"]
        assert set(probabilities) == {"angry", "fearful", "happy", "neutral", "sad"}
        assert abs(sum(probabilities.values()) - 1) < 0.01

        entries = await count(WellbeingEntry, user)
        seen = {}
        real_reply = llm_service.generate_reply
        def spy(**kwargs):
            seen.update(kwargs)
            return real_reply(**kwargs)
        with patch.object(llm_service, "generate_reply", side_effect=spy):
            with patch.object(emotion_service, "voice_probabilities", return_value={"sad": 0.5, "angry": 0.5}):
                r = await client.post(url, files=wav(fake_speech()), headers=h)
            assert r.json()["detected_emotion"] == "unclear" and seen["detected_emotion"] is None
            assert await count(WellbeingEntry, user) == entries, "unclear readings are not recorded"
            with patch.object(emotion_service, "voice_probabilities", return_value={"sad": 0.9, "angry": 0.1}):
                r = await client.post(url, files=wav(fake_speech()), headers=h)
            assert r.json()["detected_emotion"] == "sad" and seen["detected_emotion"] == "sad" and seen["spoken"]
            assert await count(WellbeingEntry, user) == entries + 1

    assert (await client.post(url, files=wav(b"0" * (settings.MAX_AUDIO_UPLOAD_BYTES + 1)), headers=h)).status_code == 413
    leftovers = [f for f in os.listdir(settings.AUDIO_UPLOAD_DIR) if f.startswith("voice_")]
    assert leftovers == [], "recordings must be deleted"

    # Spoken replies: only for the owner, in pieces, with a clear fallback signal.
    message = r.json()["assistant_message"]["id"]
    speech = f"/api/conversations/{conv}/messages/{message}/speech"
    assert (await client.get(f"{speech}/0", headers=h)).status_code == 503
    with patch.object(speech_service, "synthesize", return_value=b"RIFFfake"):
        r = await client.get(f"{speech}/0", headers=h)
        assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
        assert (await client.get(f"{speech}/99", headers=h)).status_code == 204
        stranger = await new_user(client)
        assert (await client.get(f"{speech}/0", headers=auth(stranger))).status_code == 404


async def check_face_snapshot(client):
    user = await voice_user(client)
    h = auth(user)
    url = f"/api/conversations/{(await client.post('/api/conversations', json={}, headers=h)).json()['id']}/voice"
    before = set(os.listdir(settings.AUDIO_UPLOAD_DIR))
    with patch.object(speech_service, "transcribe_audio", return_value="It has been a long week."):
        r = await client.post(url, files=with_face(fake_speech(), jpeg()), headers=h)
        assert r.status_code == 403, "faces are refused outside video mode"
        await client.patch("/api/users/preferences", json={"preferred_mode": "video"}, headers=h)

        assert (await client.post(url, files=with_face(fake_speech(), jpeg(), "image/png"), headers=h)).status_code == 415
        assert (await client.post(url, files=with_face(fake_speech(), jpeg(kind="PNG")), headers=h)).status_code == 400
        assert (await client.post(url, files=with_face(fake_speech(), b"not a picture"), headers=h)).status_code == 400
        assert (await client.post(url, files=with_face(fake_speech(), jpeg((1200, 40))), headers=h)).status_code == 400
        too_big = b"0" * (settings.MAX_FACE_UPLOAD_BYTES + 1)
        assert (await client.post(url, files=with_face(fake_speech(), too_big), headers=h)).status_code == 413

        def version(response):
            assert response.status_code == 200, response.text
            return response.json()["user_message"]["emotion_analysis"]["model_version"]
        # The real voice and face models both run here.
        assert version(await client.post(url, files=with_face(fake_speech(), jpeg()), headers=h)) == "voice_v3+face_v1"
        assert version(await client.post(url, files=wav(fake_speech()), headers=h)) == "voice_v3", "no face: voice only"
        with patch.object(emotion_service, "face_session", None):
            r = await client.post(url, files=with_face(fake_speech(), jpeg()), headers=h)
            assert version(r) == "voice_v3", "a broken face model must not stop the session"
        with patch.object(emotion_service, "voice_probabilities", return_value={}):
            r = await client.post(url, files=with_face(fake_speech(), jpeg()), headers=h)
            assert r.json()["detected_emotion"] == "unclear", "a face is never used alone"
    assert set(os.listdir(settings.AUDIO_UPLOAD_DIR)) == before, "nothing is left on disk"


async def check_live_expression(client):
    user = await voice_user(client)
    h = auth(user)
    face = lambda data=None, kind="image/jpeg": {"face_snapshot": ("face.jpg", data or jpeg(), kind)}
    url = "/api/emotion/live"
    assert (await client.post(url, files=face())).status_code == 401
    assert (await client.post(url, files=face(), headers=h)).status_code == 403, "refused outside video mode"
    await client.patch("/api/users/preferences", json={"preferred_mode": "video"}, headers=h)
    r = await client.post(url, files=face(), headers=h)
    assert r.status_code == 200 and abs(sum(r.json().values()) - 1) < 0.01, r.text
    assert (await client.post(url, files=face(b"not a picture"), headers=h)).status_code == 400
    with patch.object(emotion_service, "face_session", None):
        assert (await client.post(url, files=face(), headers=h)).status_code == 503
    assert await count(WellbeingEntry, user) == 0, "live readings are never stored"


async def check_photo(client, user, done, unfinished):
    """The picture is kept only with a finished check-in, only for its owner, and can be removed."""
    h, url = auth(user), f"/api/assessments/{done['id']}/photo"
    photo = lambda data, kind="image/jpeg": {"photo": ("photo.jpg", data, kind)}
    buffer = io.BytesIO()
    exif = Image.Exif()
    exif[0x010E] = "secret place"
    Image.effect_noise((1600, 1200), 60).convert("RGB").save(buffer, "JPEG", exif=exif, quality=70)
    assert b"secret place" in buffer.getvalue()

    assert (await client.get(url, headers=h)).status_code == 404
    assert (await client.put(f"/api/assessments/{unfinished['id']}/photo", files=photo(jpeg()), headers=h)).status_code == 409
    assert (await client.put(url, files=photo(jpeg(), "image/png"), headers=h)).status_code == 415
    assert (await client.put(url, files=photo(b"not a picture"), headers=h)).status_code == 400
    assert (await client.put(url, files=photo(b"0" * (settings.MAX_PHOTO_UPLOAD_BYTES + 1)), headers=h)).status_code == 413
    r = await client.put(url, files=photo(buffer.getvalue()), headers=h)
    assert r.status_code == 204, r.text
    r = await client.get(url, headers=h)
    assert r.headers["content-type"] == "image/jpeg" and b"secret place" not in r.content, "hidden details are dropped"
    assert Image.open(io.BytesIO(r.content)).size == (1280, 960)
    assert (await client.get(f"/api/assessments/{done['id']}", headers=h)).json()["has_photo"] is True

    stranger = auth(await new_user(client))
    for method in ("get", "delete"):
        assert (await getattr(client, method)(url, headers=stranger)).status_code == 404
    assert (await client.put(url, files=photo(jpeg()), headers=stranger)).status_code == 404
    assert (await client.delete(url, headers=h)).status_code == 204
    assert (await client.get(url, headers=h)).status_code == 404
    assert (await client.put(url, files=photo(jpeg()), headers=h)).status_code == 204  # left for the account deletion test


async def answer(client, user, state, **form):
    files = form.pop("files", None)
    return await client.post(f"/api/assessments/{state['id']}/answer", data={"step": state["step"], **form}, files=files, headers=auth(user))


async def check_assessment(client):
    user = await voice_user(client)
    h = auth(user)
    state = (await client.post("/api/assessments", json={"mode": "voice"}, headers=h)).json()
    assert state["kind"] == "open" and "Asha" in state["prompt"] and state["total_steps"] == 6

    state = (await answer(client, user, state, text="Not great")).json()
    assert state["step"] == "open_follow_up" and state["step_number"] == 1, "a short answer gets one follow-up"
    state = (await answer(client, user, state, text="Busy")).json()
    assert state["step"] == "nervous", "there is no follow-up to a follow-up"
    assert flow.THANKS in state["prompt"] and flow.BEFORE_SCALE in state["prompt"], "a reaction leads into the question"
    assert state["options"] == flow.SCALE_OPTIONS

    with patch.object(speech_service, "transcribe_audio", return_value="yeah, kind of"), \
         patch.object(emotion_service, "voice_probabilities", return_value={"fearful": 0.8, "sad": 0.2}):
        r = (await answer(client, user, state, files=wav(fake_speech()))).json()
        assert r["needs_choice"] and r["step"] == "nervous"
    with patch.object(speech_service, "transcribe_audio", return_value="Nearly every day."), \
         patch.object(emotion_service, "voice_probabilities", return_value={"fearful": 0.8, "sad": 0.2}):
        r = (await answer(client, user, state, files=wav(fake_speech()))).json()
        assert r["emotion"] == "fearful" and r["step"] == "worry"
        assert r["emotion_scores"] == {"fearful": 0.8, "sad": 0.2}
        assert r["prompt"].startswith(flow.SCALE_REACTIONS[3][1]), r["prompt"]
    assert (await answer(client, user, state, choice=0)).status_code == 409, "a repeated answer is refused"
    state = r
    assert (await answer(client, user, state, choice=7)).status_code == 422
    assert (await answer(client, user, state)).status_code == 422
    for choice in (2, 0, 1):
        state = (await answer(client, user, state, choice=choice)).json()
    assert state["step"] == "support"
    state = (await answer(client, user, state, text="My sister calls me most evenings and that helps.")).json()

    assert state["status"] == "completed" and flow.CLOSING in state["prompt"]
    report = state["report"]
    assert (report["score"], report["band"], report["anxiety_score"], report["low_mood_score"]) == (6, "moderate", 5, 1)
    assert report["focus"] == ["anxiety"] and len(report["answers"]) == 7
    assert report["answers"][2]["question"] == flow.STEPS[1]["prompt"], "the report shows the question alone"
    assert [e["emotion"] for e in report["emotions"]] == ["fearful"]

    listed = (await client.get("/api/assessments", headers=h)).json()
    assert listed[0]["band"] == "moderate"
    stranger = await new_user(client)
    assert (await client.get(f"/api/assessments/{state['id']}", headers=auth(stranger))).status_code == 404
    assert (await client.get(f"/api/assessments/{state['id']}/speech/0", headers=auth(stranger))).status_code == 404
    assert (await answer(client, stranger, state, choice=0)).status_code == 404

    # The next conversation knows about the check-in.
    seen = {}
    conv = (await client.post("/api/conversations", json={}, headers=h)).json()["id"]
    with patch.object(llm_service, "generate_reply", side_effect=lambda **k: seen.update(k) or "ok"):
        await client.post(f"/api/conversations/{conv}/messages", json={"text": "hello"}, headers=h)
    assert seen["check_in"] == report["summary"]

    r = (await client.get("/api/doctors", params={"focus": report["focus"]}, headers=h)).json()
    assert len(r) == 8 and "anxiety" in r[0]["specialties"]
    assert all(d["is_demo"] and d["email"].endswith("@example.com") and d["phone"].startswith("+1 202-555-01") for d in r)
    assert (await client.get("/api/doctors")).status_code == 401

    unfinished = (await client.post("/api/assessments", json={}, headers=h)).json()
    await check_photo(client, user, state, unfinished)

    # Deleting the account removes everything.
    assert (await client.delete("/api/users/data", headers=h)).status_code == 200
    assert await count(Assessment, user) == 0 and await count(VoiceBaseline, user) == 0
    async with AsyncSessionLocal() as db:
        assert await db.get(AssessmentPhoto, state["id"]) is None, "the picture goes with the account"


async def check_skip_and_crisis(client):
    user = await new_user(client)
    h = auth(user)
    first = (await client.post("/api/assessments", json={}, headers=h)).json()
    second = (await client.post("/api/assessments", json={}, headers=h)).json()
    assert (await client.get(f"/api/assessments/{first['id']}", headers=h)).json()["status"] == "skipped"
    r = (await client.post(f"/api/assessments/{second['id']}/skip", headers=h)).json()
    assert r["status"] == "skipped" and r["report"] is None
    assert (await answer(client, user, second, text="hello again")).status_code == 409

    state = (await client.post("/api/assessments", json={}, headers=h)).json()
    r = (await answer(client, user, state, text="Honestly I want to end my life")).json()
    assert r["status"] == "stopped_crisis" and "14416" in r["crisis_reply"] and r["report"] is None
    assert (await answer(client, user, state, text="hi")).status_code == 409


def test_reactions():
    """Only a short statement is used as a reaction, and a follow-up only when one is allowed."""
    def react(raw, **kwargs):
        with patch.object(llm_service, "client", object()), patch.object(llm_service, "_complete", return_value=raw):
            return llm_service.react("How are you?", "Tired", **kwargs)
    assert react('{"reaction": "Being tired all week is hard.", "follow_up": "Since when?"}') == ("Being tired all week is hard.", "Since when?")
    assert react('{"reaction": "Hard.", "follow_up": "Since when?"}', may_follow_up=False) == ("Hard.", None)
    assert react('{"reaction": "Why?", "follow_up": null}') == (None, None)
    assert react("nonsense") == (None, None) and react(None) == (None, None)


async def run_api_checks():
    await init_db()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        with patch.object(memory_service, "extract_memories_and_events", return_value={"memories": [], "events": []}):
            for check in (check_modes_and_calibration, check_voice_turn, check_face_snapshot, check_live_expression, check_assessment, check_skip_and_crisis):
                await check(client)
                print("PASS", check.__name__)
    await engine.dispose()


def test_api():
    asyncio.run(run_api_checks())


if __name__ == "__main__":
    for test in (test_scale_parsing, test_scoring, test_speech_splitting, test_unclear_cutoff, test_face_fusion, test_reactions, test_live_expression_at_rest):
        test()
        print("PASS", test.__name__)
    test_api()
