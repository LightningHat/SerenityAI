"""Steps shared by every place a user speaks or writes: chat, voice sessions and check-ins."""
import asyncio
import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple

import numpy as np
from fastapi import HTTPException, Response, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from backend.app.core.config import settings
from backend.app.ml import face_model
from backend.app.models.assessment import Assessment, FaceBaseline, VoiceBaseline
from backend.app.models.conversation import Conversation, EmotionAnalysis, Message
from backend.app.models.memory import Memory
from backend.app.models.user import User
from backend.app.models.wellbeing import WellbeingEntry
from backend.app.services.emotion_service import EmotionReading, emotion_service
from backend.app.services.llm_service import llm_service
from backend.app.services.memory_service import memory_service
from backend.app.services.safety_service import CRISIS_RESPONSE, safety_service
from backend.app.services.speech_service import speech_service, split_for_speech

logger = logging.getLogger(__name__)

AUDIO_EXTENSIONS = {".webm", ".wav", ".mp4", ".m4a", ".ogg", ".mp3"}
STRESS_BY_EMOTION = {"fearful": 8, "angry": 8, "sad": 8, "happy": 2, "calm": 2}


class TemporaryAudio:
    """Keeps an upload on disk only while it is being analysed."""

    def __init__(self, upload: UploadFile):
        self.upload = upload
        extension = os.path.splitext(upload.filename or "")[1].lower()
        extension = extension if extension in AUDIO_EXTENSIONS else ".webm"
        self.path = os.path.join(settings.AUDIO_UPLOAD_DIR, f"voice_{uuid.uuid4().hex}{extension}")

    async def __aenter__(self) -> str:
        data = await self.upload.read(settings.MAX_AUDIO_UPLOAD_BYTES + 1)
        if len(data) > settings.MAX_AUDIO_UPLOAD_BYTES:
            raise HTTPException(413, "That recording is too long.")
        if len(data) < 1000:
            raise HTTPException(
                400, "The recorded audio was too short or empty. Please speak for at least 1-2 seconds."
            )
        os.makedirs(settings.AUDIO_UPLOAD_DIR, exist_ok=True)
        try:
            with open(self.path, "wb") as handle:
                handle.write(data)
        except Exception:
            self._remove()
            raise
        return self.path

    async def __aexit__(self, *_):
        self._remove()

    def _remove(self):
        try:
            if os.path.exists(self.path):
                os.remove(self.path)
        except OSError as e:
            logger.error("Could not delete a temporary recording: %s", e)


async def get_baseline(db: AsyncSession, user: User) -> Optional[dict]:
    """The user's neutral voice, unless it was measured for an older model."""
    stored = await db.get(VoiceBaseline, user.id)
    if stored and stored.model_version == emotion_service.model_version:
        return stored.features_json
    return None


async def get_resting_face(db: AsyncSession, user: User) -> Optional[dict]:
    stored = await db.get(FaceBaseline, user.id)
    if stored and stored.model_version == face_model.MODEL_VERSION:
        return stored.scores_json
    return None


async def read_snapshot(user: User, upload: Optional[UploadFile]) -> Optional[np.ndarray]:
    """Decodes a face snapshot in memory. It is accepted only in video mode and never saved."""
    if upload is None:
        return None
    if not user.preferences or user.preferences.preferred_mode != "video" or not user.preferences.voice_analysis_enabled:
        raise HTTPException(403, "Face snapshots are only used in video mode.")
    if upload.content_type != "image/jpeg":
        raise HTTPException(415, "The face snapshot must be a JPEG.")
    data = await upload.read(settings.MAX_FACE_UPLOAD_BYTES + 1)
    if len(data) > settings.MAX_FACE_UPLOAD_BYTES:
        raise HTTPException(413, "The face snapshot is too large.")
    try:
        return await asyncio.to_thread(face_model.decode_face, data)
    except ValueError as error:
        raise HTTPException(400, str(error))


async def understand_voice(
    db: AsyncSession, user: User, upload: UploadFile, snapshot: Optional[UploadFile] = None
) -> Tuple[str, EmotionReading]:
    """Transcribes a recording and, with consent, estimates its emotion."""
    face = await read_snapshot(user, snapshot)
    resting_face = await get_resting_face(db, user) if face is not None else None
    consented = bool(user.preferences and user.preferences.voice_analysis_enabled)
    baseline = await get_baseline(db, user) if consented else None
    async with TemporaryAudio(upload) as path:
        text, reading = await asyncio.gather(
            asyncio.to_thread(speech_service.transcribe_audio, path),
            asyncio.to_thread(emotion_service.read, path, baseline, face, resting_face),
        )
    if not text.strip():
        raise HTTPException(422, "I couldn't make out any words. Please try again, or switch to text.")
    return text.strip(), reading


def record_wellbeing(db: AsyncSession, user: User, reading: EmotionReading, source: str) -> None:
    """Adds a confident reading to the user's trends. Unclear readings are left out."""
    if reading.is_clear:
        db.add(WellbeingEntry(
            user_id=user.id,
            mood=reading.emotion,
            stress=STRESS_BY_EMOTION.get(reading.emotion, 5),
            emotion_summary={reading.emotion: 1},
            source=source,
        ))


async def recent_check_in(db: AsyncSession, user: User) -> Optional[str]:
    """A short note about the latest check-in, so conversations can build on it."""
    since = datetime.now(timezone.utc) - timedelta(days=14)
    latest = (await db.execute(
        select(Assessment)
        .where(
            Assessment.user_id == user.id,
            Assessment.status == "completed",
            Assessment.completed_at >= since,
        )
        .order_by(Assessment.completed_at.desc())
        .limit(1)
    )).scalar_one_or_none()
    return latest.report_json.get("summary") if latest and latest.report_json else None


async def reply_to(
    db: AsyncSession,
    user: User,
    conversation: Conversation,
    text: str,
    reading: Optional[EmotionReading] = None,
    spoken: bool = False,
) -> Tuple[Message, Message, bool]:
    """Saves the user's message and Serenity's reply. Returns both, and whether it was a crisis."""
    history = [{"sender": m.sender, "text": m.text} for m in conversation.messages[-6:]]
    is_first = not conversation.messages

    user_message = Message(conversation_id=conversation.id, sender="user", text=text)
    db.add(user_message)
    await db.flush()

    if reading and reading.probabilities:
        db.add(EmotionAnalysis(
            message_id=user_message.id,
            emotion=reading.emotion,
            probabilities_json=reading.probabilities,
            model_version=reading.model_version,
        ))
        record_wellbeing(db, user, reading, "voice_conversation")

    is_crisis, reply = safety_service.check_crisis(text)
    if not is_crisis:
        memories = (await db.execute(select(Memory).where(Memory.user_id == user.id))).scalars().all()
        reply = await asyncio.to_thread(
            llm_service.generate_reply,
            user_message=text,
            detected_emotion=reading.emotion if reading and reading.is_clear else None,
            recent_messages=history,
            memories=memory_service.retrieve_relevant_memories(text, memories),
            user_name=user.name,
            check_in=await recent_check_in(db, user),
            spoken=spoken,
        )

    assistant_message = Message(conversation_id=conversation.id, sender="assistant", text=reply)
    db.add(assistant_message)
    if is_first:
        conversation.title = text[:35] + ("..." if len(text) > 35 else "")
    await db.commit()
    return user_message, assistant_message, is_crisis


async def speech_response(text: str, index: int) -> Response:
    """One spoken piece of a reply as WAV. 204 means there are no more pieces."""
    if text == CRISIS_RESPONSE:
        # The helpline list is on screen; reading phone numbers aloud would bury it.
        text = text.split("\n\n")[0]
    chunks = split_for_speech(text)
    if index < 0 or index >= len(chunks):
        return Response(status_code=204)
    audio = await asyncio.to_thread(speech_service.synthesize, chunks[index])
    if not audio:
        raise HTTPException(503, "Spoken replies are unavailable right now.")
    return Response(content=audio, media_type="audio/wav", headers={"Cache-Control": "private, no-store"})
