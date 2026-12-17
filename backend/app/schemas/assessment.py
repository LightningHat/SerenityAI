from datetime import datetime
from typing import Dict, List, Literal, Optional
from pydantic import BaseModel

class AssessmentStart(BaseModel):
    mode: Literal["text", "voice", "video"] = "text"

class EmotionPoint(BaseModel):
    step: str
    emotion: str
    confidence: float
    leaning: Optional[str] = None

class AssessmentReport(BaseModel):
    score: int
    max_score: int = 12
    band: str
    anxiety_score: int
    low_mood_score: int
    focus: List[str]
    summary: str
    next_steps: List[str]
    emotions: List[EmotionPoint]
    answers: List[Dict]

class AssessmentState(BaseModel):
    id: str
    mode: str
    status: str
    step: str
    step_number: int
    total_steps: int
    prompt: str
    kind: str  # open or scale
    options: List[str] = []
    created_at: datetime
    # What the last answer was understood as.
    transcript: Optional[str] = None
    emotion: Optional[str] = None
    emotion_scores: Optional[Dict[str, float]] = None
    needs_choice: bool = False
    crisis_reply: Optional[str] = None
    report: Optional[AssessmentReport] = None
    has_photo: bool = False

class AssessmentListItem(BaseModel):
    id: str
    status: str
    mode: str
    created_at: datetime
    band: Optional[str] = None
    score: Optional[int] = None

class Doctor(BaseModel):
    id: str
    name: str
    title: str
    specialties: List[str]
    languages: List[str]
    approach: str
    email: str
    phone: str
    is_demo: bool = True
