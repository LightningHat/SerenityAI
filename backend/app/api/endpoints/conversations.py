import asyncio
import logging
from datetime import datetime, timezone, timedelta
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, status, BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.orm import selectinload

from backend.app.api.deps import get_db, get_current_user
from backend.app.db.session import AsyncSessionLocal
from backend.app.models.user import User
from backend.app.models.conversation import Conversation, Message
from backend.app.models.memory import Memory
from backend.app.models.event import Event, Notification
from backend.app.schemas.conversation import (
    ConversationCreate,
    ConversationResponse,
    MessageCreate,
    ChatResponsePayload
)
from backend.app.services.emotion_service import EmotionReading
from backend.app.services.memory_service import memory_service
from backend.app.services.turn_service import reply_to, speech_response, understand_voice

logger = logging.getLogger(__name__)

async def bg_extract_memories_and_events(user_id: str, message_id: str, text: str):
    """Background task to extract facts and scheduled events without delaying user response."""
    try:
        extracted = await asyncio.to_thread(memory_service.extract_memories_and_events, text)
        memories = [
            m for m in extracted.get("memories", [])
            if isinstance(m, dict) and str(m.get("content", "")).strip()
        ]
        events = [e for e in extracted.get("events", []) if isinstance(e, dict)]
        if not memories and not events:
            return

        # If the model captured a meaningful event but skipped the memory list,
        # keep a lightweight note of what the user shared so Memory stays useful.
        if not memories and events:
            cleaned = " ".join(text.split())[:200]
            memories = [{
                "type": "fact",
                "content": f"User mentioned: {cleaned}",
                "importance": 0.6,
            }]

        allowed_types = {"fact", "preference", "goal", "person", "milestone"}

        async with AsyncSessionLocal() as bg_db:
            for mem_item in memories[:5]:
                mem_type = str(mem_item.get("type", "fact")).lower()
                if mem_type not in allowed_types:
                    mem_type = "fact"
                try:
                    importance = float(mem_item.get("importance", 0.7))
                except (TypeError, ValueError):
                    importance = 0.7
                importance = max(0.1, min(1.0, importance))
                new_mem = Memory(
                    user_id=user_id,
                    type=mem_type,
                    content=str(mem_item.get("content", "")).strip()[:500],
                    importance=importance,
                    source_message_id=message_id
                )
                bg_db.add(new_mem)

            for ev_item in events[:5]:
                hours_offset = ev_item.get("relative_hours_from_now", 24)
                event_time = datetime.now(timezone.utc) + timedelta(hours=hours_offset)
                new_event = Event(
                    user_id=user_id,
                    title=ev_item.get("title", "Important Event"),
                    event_time=event_time,
                    follow_up_enabled=True,
                    status="confirmed",
                    source_message_id=message_id
                )
                bg_db.add(new_event)
                await bg_db.flush()

                notif_time = event_time + timedelta(hours=2)
                notification = Notification(
                    user_id=user_id,
                    event_id=new_event.id,
                    message=f"How did your {new_event.title} go today?",
                    scheduled_at=notif_time,
                    status="pending"
                )
                bg_db.add(notification)

            await bg_db.commit()
            logger.info(f"Background extraction saved {len(memories)} memories and {len(events)} events for user {user_id}")
    except Exception as e:
        logger.warning(f"Background memory extraction failed: {e}")

router = APIRouter()

@router.get("", response_model=List[ConversationResponse])
async def list_conversations(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    stmt = (
        select(Conversation)
        .options(
            selectinload(Conversation.messages).selectinload(Message.emotion_analysis)
        )
        .where(Conversation.user_id == current_user.id)
        .order_by(Conversation.started_at.desc())
    )
    result = await db.execute(stmt)
    return result.scalars().all()

@router.post("", response_model=ConversationResponse, status_code=status.HTTP_201_CREATED)
async def create_conversation(
    conv_in: ConversationCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    conv = Conversation(
        user_id=current_user.id,
        title=conv_in.title or "New Conversation"
    )
    db.add(conv)
    await db.commit()

    # Re-fetch with eager loaded relationships to satisfy Pydantic response serialization
    stmt = (
        select(Conversation)
        .options(
            selectinload(Conversation.messages).selectinload(Message.emotion_analysis)
        )
        .where(Conversation.id == conv.id)
    )
    loaded_conv = (await db.execute(stmt)).scalar_one()
    return loaded_conv

async def load_conversation(db: AsyncSession, user: User, conversation_id: str) -> Conversation:
    stmt = (
        select(Conversation)
        .options(
            selectinload(Conversation.messages).selectinload(Message.emotion_analysis)
        )
        .where(Conversation.id == conversation_id, Conversation.user_id == user.id)
    )
    conv = (await db.execute(stmt)).scalar_one_or_none()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return conv

@router.get("/{conversation_id}", response_model=ConversationResponse)
async def get_conversation(
    conversation_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    return await load_conversation(db, current_user, conversation_id)

async def send_turn(
    db: AsyncSession,
    user: User,
    conversation: Conversation,
    text: str,
    background_tasks: BackgroundTasks,
    reading: Optional[EmotionReading] = None,
    spoken: bool = False,
) -> ChatResponsePayload:
    user_msg, asst_msg, is_crisis = await reply_to(db, user, conversation, text, reading, spoken)

    # Extract memories & events without delaying the reply (skipped on crisis messages)
    if not is_crisis:
        background_tasks.add_task(
            bg_extract_memories_and_events,
            user_id=user.id,
            message_id=user_msg.id,
            text=text
        )

    # Eagerly load relationships on messages for Pydantic serialization
    loaded = (await db.execute(
        select(Message)
        .options(selectinload(Message.emotion_analysis))
        .where(Message.id.in_([user_msg.id, asst_msg.id]))
        .execution_options(populate_existing=True)
    )).scalars().all()
    by_id = {message.id: message for message in loaded}
    return ChatResponsePayload(
        user_message=by_id[user_msg.id],
        assistant_message=by_id[asst_msg.id],
        detected_emotion=reading.emotion if reading else None,
        is_crisis=is_crisis,
    )

@router.post("/{conversation_id}/messages", response_model=ChatResponsePayload)
async def send_text_message(
    conversation_id: str,
    message_in: MessageCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    conv = await load_conversation(db, current_user, conversation_id)
    return await send_turn(db, current_user, conv, message_in.text, background_tasks)

@router.post("/{conversation_id}/voice", response_model=ChatResponsePayload)
async def send_voice_message(
    conversation_id: str,
    background_tasks: BackgroundTasks,
    audio_file: UploadFile = File(...),
    face_snapshot: Optional[UploadFile] = File(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    conv = await load_conversation(db, current_user, conversation_id)
    text, reading = await understand_voice(db, current_user, audio_file, face_snapshot)
    return await send_turn(db, current_user, conv, text, background_tasks, reading, spoken=True)

@router.get("/{conversation_id}/messages/{message_id}/speech/{index}")
async def get_message_speech(
    conversation_id: str,
    message_id: str,
    index: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    message = (await db.execute(
        select(Message)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(
            Message.id == message_id,
            Message.sender == "assistant",
            Conversation.id == conversation_id,
            Conversation.user_id == current_user.id,
        )
    )).scalar_one_or_none()
    if not message:
        raise HTTPException(status_code=404, detail="Message not found")
    return await speech_response(message.text, index)
