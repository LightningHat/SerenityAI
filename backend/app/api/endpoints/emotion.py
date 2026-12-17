import asyncio
from typing import Dict

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.api.deps import get_current_user, get_db
from backend.app.ml import face_model
from backend.app.models.user import User
from backend.app.services.emotion_service import emotion_service
from backend.app.services.turn_service import get_resting_face, read_snapshot

router = APIRouter()

@router.post("/live", response_model=Dict[str, float])
async def read_live_expression(
    face_snapshot: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Reads one face for the on-screen display. Neither the picture nor the result is stored."""
    face = await read_snapshot(current_user, face_snapshot)
    resting = await get_resting_face(db, current_user)
    scores = await asyncio.to_thread(emotion_service.face_scores, face)
    if scores is None:
        raise HTTPException(status_code=503, detail="Live expression reading is unavailable.")
    return {label: round(p, 3) for label, p in face_model.live_probabilities(scores, resting).items()}
