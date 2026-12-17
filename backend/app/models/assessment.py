from datetime import datetime, timezone as dt_timezone
import uuid
from sqlalchemy import Column, String, DateTime, ForeignKey, JSON, LargeBinary
from sqlalchemy.orm import relationship
from backend.app.db.session import Base

def generate_uuid() -> str:
    return str(uuid.uuid4())

class VoiceBaseline(Base):
    """Measurements of a user's neutral voice. The recording itself is never stored."""
    __tablename__ = "voice_baselines"

    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    features_json = Column(JSON, nullable=False)
    model_version = Column(String(50), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(dt_timezone.utc), onupdate=lambda: datetime.now(dt_timezone.utc), nullable=False)

    user = relationship("User", back_populates="voice_baseline")

class FaceBaseline(Base):
    """Scores for a user's resting face, used in video mode. The picture itself is never stored."""
    __tablename__ = "face_baselines"

    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    scores_json = Column(JSON, nullable=False)
    model_version = Column(String(50), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(dt_timezone.utc), onupdate=lambda: datetime.now(dt_timezone.utc), nullable=False)

    user = relationship("User", back_populates="face_baseline")

class Assessment(Base):
    """One guided check-in and the report it produced."""
    __tablename__ = "assessments"

    id = Column(String(36), primary_key=True, default=generate_uuid, index=True)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    mode = Column(String(20), nullable=False)
    status = Column(String(20), default="in_progress", nullable=False) # in_progress, completed, skipped, stopped_crisis
    step = Column(String(40), nullable=False) # key of the question being asked
    prompt = Column(String(500), nullable=False) # the question as worded for this user
    answers_json = Column(JSON, nullable=False, default=list)
    report_json = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(dt_timezone.utc), nullable=False)
    completed_at = Column(DateTime(timezone=True), nullable=True)

    user = relationship("User", back_populates="assessments")

class AssessmentPhoto(Base):
    """A picture the user chose to take and keep with a report. Removed with the report or on request."""
    __tablename__ = "assessment_photos"

    assessment_id = Column(String(36), ForeignKey("assessments.id", ondelete="CASCADE"), primary_key=True)
    image = Column(LargeBinary, nullable=False) # JPEG
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(dt_timezone.utc), nullable=False)
