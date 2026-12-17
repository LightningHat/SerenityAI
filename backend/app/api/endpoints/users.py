import asyncio
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from backend.app.api.deps import get_db, get_current_user
from backend.app.models.user import User, UserPreference
from backend.app.ml import face_model
from backend.app.ml.voice_features import NotEnoughSpeech
from backend.app.models.assessment import FaceBaseline, VoiceBaseline
from backend.app.schemas.user import UserPreferenceUpdate, UserPreferenceResponse
from backend.app.services.emotion_service import emotion_service
from backend.app.services.turn_service import TemporaryAudio, get_baseline, get_resting_face, read_snapshot

router = APIRouter()

@router.patch("/preferences", response_model=UserPreferenceResponse)
async def update_preferences(
    pref_in: UserPreferenceUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    stmt = select(UserPreference).where(UserPreference.user_id == current_user.id)
    result = await db.execute(stmt)
    pref = result.scalar_one_or_none()

    if not pref:
        pref = UserPreference(user_id=current_user.id, preferred_mode="hybrid", voice_analysis_enabled=False)
        db.add(pref)

    update_data = pref_in.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(pref, field, value)

    # Voice and video sessions always include emotion detection, so they need consent.
    if pref.preferred_mode in ("voice", "video") and not pref.voice_analysis_enabled:
        if "preferred_mode" in update_data:
            raise HTTPException(status_code=400, detail="Voice and video sessions need your consent to emotion analysis.")
        pref.preferred_mode = "text"
    if not pref.voice_analysis_enabled:
        await db.execute(delete(VoiceBaseline).where(VoiceBaseline.user_id == current_user.id))
        await db.execute(delete(FaceBaseline).where(FaceBaseline.user_id == current_user.id))

    await db.commit()
    await db.refresh(pref)
    return pref

@router.get("/voice-baseline")
async def has_voice_baseline(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    return {
        "calibrated": await get_baseline(db, current_user) is not None,
        "face_calibrated": await get_resting_face(db, current_user) is not None,
    }

@router.put("/voice-baseline")
async def save_voice_baseline(
    audio_file: UploadFile = File(...),
    face_snapshot: Optional[UploadFile] = File(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Learns the user's neutral voice, and resting face in video mode.

    Only the measurements are kept, not the recording or the picture.
    """
    if not (current_user.preferences and current_user.preferences.voice_analysis_enabled):
        raise HTTPException(status_code=403, detail="Please consent to emotion analysis first.")
    face = await read_snapshot(current_user, face_snapshot)
    async with TemporaryAudio(audio_file) as path:
        try:
            features = await asyncio.to_thread(emotion_service.calibrate, path)
        except NotEnoughSpeech:
            raise HTTPException(status_code=422, detail="I couldn't hear enough speech. Please read the sentences again, a little closer to the microphone.")
    await db.merge(VoiceBaseline(
        user_id=current_user.id,
        features_json=features,
        model_version=emotion_service.model_version,
    ))
    scores = await asyncio.to_thread(emotion_service.face_scores, face) if face is not None else None
    if scores:
        await db.merge(FaceBaseline(
            user_id=current_user.id,
            scores_json=scores,
            model_version=face_model.MODEL_VERSION,
        ))
    await db.commit()
    return {"calibrated": True, "face_calibrated": scores is not None}

@router.delete("/data", status_code=status.HTTP_200_OK)
async def delete_user_account_and_data(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # Cascading delete will remove user_preferences, conversations, messages, emotion analyses, memories, events, notifications, wellbeing entries, and interventions
    await db.delete(current_user)
    await db.commit()
    return {"message": "All user data, conversations, and account records have been permanently deleted."}
