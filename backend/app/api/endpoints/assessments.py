import asyncio
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from backend.app.api.deps import get_current_user, get_db
from backend.app.core.config import settings
from backend.app.ml.face_model import clean_photo
from backend.app.models.assessment import Assessment, AssessmentPhoto
from backend.app.models.user import User
from backend.app.schemas.assessment import AssessmentListItem, AssessmentStart, AssessmentState
from backend.app.services import assessment_service as flow
from backend.app.services.emotion_service import EmotionReading
from backend.app.services.llm_service import llm_service
from backend.app.services.safety_service import safety_service
from backend.app.services.turn_service import record_wellbeing, speech_response, understand_voice

router = APIRouter()

def to_state(assessment: Assessment, **last_answer) -> AssessmentState:
    step = flow.base_step(assessment.step)
    is_open = step["kind"] == "open"
    return AssessmentState(
        id=assessment.id,
        mode=assessment.mode,
        status=assessment.status,
        step=assessment.step,
        step_number=flow.step_number(assessment.step),
        total_steps=len(flow.STEPS),
        prompt=assessment.prompt,
        kind=step["kind"],
        options=[] if is_open else flow.SCALE_OPTIONS,
        created_at=assessment.created_at,
        report=assessment.report_json,
        **last_answer,
    )

async def load_assessment(db: AsyncSession, user: User, assessment_id: str, lock: bool = False) -> Assessment:
    stmt = select(Assessment).where(Assessment.id == assessment_id, Assessment.user_id == user.id)
    if lock:
        stmt = stmt.with_for_update()
    assessment = (await db.execute(stmt)).scalar_one_or_none()
    if not assessment:
        raise HTTPException(status_code=404, detail="Check-in not found")
    return assessment

@router.post("", response_model=AssessmentState, status_code=status.HTTP_201_CREATED)
async def start_assessment(
    start: AssessmentStart,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # Only one check-in runs at a time; an abandoned one counts as skipped.
    unfinished = (await db.execute(
        select(Assessment).where(Assessment.user_id == current_user.id, Assessment.status == "in_progress")
    )).scalars().all()
    for old in unfinished:
        old.status = "skipped"

    first = flow.STEPS[0]
    assessment = Assessment(
        user_id=current_user.id,
        mode=start.mode,
        step=first["key"],
        prompt=first["prompt"].format(name=current_user.name.split()[0] if current_user.name.split() else "there"),
        answers_json=[],
    )
    db.add(assessment)
    await db.commit()
    return to_state(assessment)

@router.get("", response_model=List[AssessmentListItem])
async def list_assessments(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    items = (await db.execute(
        select(Assessment).where(Assessment.user_id == current_user.id).order_by(Assessment.created_at.desc())
    )).scalars().all()
    return [
        AssessmentListItem(
            id=item.id,
            status=item.status,
            mode=item.mode,
            created_at=item.created_at,
            band=(item.report_json or {}).get("band"),
            score=(item.report_json or {}).get("score"),
        )
        for item in items
    ]

@router.get("/{assessment_id}", response_model=AssessmentState)
async def get_assessment(
    assessment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    assessment = await load_assessment(db, current_user, assessment_id)
    return to_state(assessment, has_photo=await db.get(AssessmentPhoto, assessment.id) is not None)

@router.put("/{assessment_id}/photo", status_code=status.HTTP_204_NO_CONTENT)
async def save_photo(
    assessment_id: str,
    photo: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Keeps the picture the user took at the end of a check-in with its report."""
    assessment = await load_assessment(db, current_user, assessment_id)
    if assessment.status != "completed":
        raise HTTPException(status_code=409, detail="A picture can only be added to a finished check-in.")
    if photo.content_type != "image/jpeg":
        raise HTTPException(status_code=415, detail="The picture must be a JPEG.")
    data = await photo.read(settings.MAX_PHOTO_UPLOAD_BYTES + 1)
    if len(data) > settings.MAX_PHOTO_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="That picture is too large.")
    try:
        image = await asyncio.to_thread(clean_photo, data)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    await db.merge(AssessmentPhoto(assessment_id=assessment.id, image=image))
    await db.commit()

@router.get("/{assessment_id}/photo")
async def get_photo(
    assessment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    assessment = await load_assessment(db, current_user, assessment_id)
    photo = await db.get(AssessmentPhoto, assessment.id)
    if not photo:
        raise HTTPException(status_code=404, detail="This report has no picture.")
    return Response(content=photo.image, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})

@router.delete("/{assessment_id}/photo", status_code=status.HTTP_204_NO_CONTENT)
async def delete_photo(
    assessment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    assessment = await load_assessment(db, current_user, assessment_id)
    photo = await db.get(AssessmentPhoto, assessment.id)
    if photo:
        await db.delete(photo)
        await db.commit()

@router.post("/{assessment_id}/skip", response_model=AssessmentState)
async def skip_assessment(
    assessment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    assessment = await load_assessment(db, current_user, assessment_id, lock=True)
    if assessment.status == "in_progress":
        assessment.status = "skipped"
        await db.commit()
    return to_state(assessment)

@router.get("/{assessment_id}/speech/{index}")
async def get_prompt_speech(
    assessment_id: str,
    index: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    assessment = await load_assessment(db, current_user, assessment_id)
    return await speech_response(assessment.prompt, index)

@router.post("/{assessment_id}/answer", response_model=AssessmentState)
async def answer_assessment(
    assessment_id: str,
    step: str = Form(...),
    choice: Optional[int] = Form(None, ge=0, le=3),
    text: Optional[str] = Form(None, max_length=4000),
    audio_file: Optional[UploadFile] = File(None),
    face_snapshot: Optional[UploadFile] = File(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    assessment = await load_assessment(db, current_user, assessment_id, lock=True)
    # `step` guards against a double tap being counted as the next question's answer.
    if assessment.status != "in_progress" or assessment.step != step:
        raise HTTPException(status_code=409, detail="That question has already been answered.")

    current = flow.base_step(step)
    is_scale = current["kind"] == "scale"
    reading = EmotionReading()
    if audio_file is not None:
        answer, reading = await understand_voice(db, current_user, audio_file, face_snapshot)
    elif is_scale and choice is not None:
        answer = flow.SCALE_OPTIONS[choice]
    else:
        answer = (text or "").strip()
    if not answer:
        raise HTTPException(status_code=422, detail="Please answer the question, or skip the check-in.")

    heard = {
        "transcript": answer,
        "emotion": reading.emotion if reading.probabilities else None,
        "emotion_scores": reading.probabilities or None,
    }

    is_crisis, crisis_reply = safety_service.check_crisis(answer)
    if is_crisis:
        assessment.status = "stopped_crisis"
        assessment.completed_at = datetime.now(timezone.utc)
        await db.commit()
        return to_state(assessment, crisis_reply=crisis_reply, **heard)

    value = None
    if is_scale:
        value = choice if audio_file is None and choice is not None else flow.parse_scale(answer)
        if value is None:
            # Nothing is stored: the user is asked to tap the option they meant.
            return to_state(assessment, needs_choice=True, **heard)
        if flow.SCALE_OPTIONS[value].lower() not in answer.lower():
            answer = f"{answer} ({flow.SCALE_OPTIONS[value]})"

    # Reassigning the list, rather than appending, is what makes the change get saved.
    answers = assessment.answers_json + [{
        "step": step,
        "question": flow.question_for(step, assessment.prompt),
        "answer": answer,
        "value": value,
        "emotion": reading.emotion if reading.probabilities else None,
        "confidence": reading.confidence,
        "leaning": reading.leaning,
    }]
    assessment.answers_json = answers
    record_wellbeing(db, current_user, reading, "checkin")

    if is_scale:
        reaction = flow.scale_reaction(step, value)
    else:
        reaction, follow_up = await asyncio.to_thread(
            llm_service.react,
            assessment.prompt,
            answer,
            reading.emotion if reading.is_clear else None,
            not flow.is_follow_up(step),
        )
        reaction = reaction or flow.THANKS
        if follow_up:
            assessment.step = step + flow.FOLLOW_UP
            assessment.prompt = f"{reaction} {follow_up}"
            await db.commit()
            return to_state(assessment, **heard)

    upcoming = flow.next_step(step)
    if upcoming:
        assessment.step = upcoming["key"]
        bridge = f"{flow.BEFORE_SCALE} " if upcoming["kind"] == "scale" and not is_scale else ""
        assessment.prompt = f"{reaction} {bridge}{upcoming['prompt']}"
    else:
        report = flow.build_report(answers, None)
        summary = await asyncio.to_thread(llm_service.summarize_check_in, answers, report["band"])
        if summary:
            report["summary"] = summary
        assessment.report_json = report
        assessment.prompt = f"{reaction} {flow.CLOSING}"
        assessment.status = "completed"
        assessment.completed_at = datetime.now(timezone.utc)
    await db.commit()
    return to_state(assessment, **heard)
