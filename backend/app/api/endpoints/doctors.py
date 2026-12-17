import json
from pathlib import Path
from typing import List

from fastapi import APIRouter, Depends, Query

from backend.app.api.deps import get_current_user
from backend.app.models.user import User
from backend.app.schemas.assessment import Doctor

router = APIRouter()

# Invented people. Their emails use example.com and their numbers the range
# reserved for fiction, so nobody real can be contacted by mistake.
DEMO_DOCTORS = json.loads(
    (Path(__file__).resolve().parents[2] / "data" / "demo_doctors.json").read_text(encoding="utf-8")
)

@router.get("", response_model=List[Doctor])
async def list_doctors(
    focus: List[str] = Query(default=[]),
    current_user: User = Depends(get_current_user)
):
    """Demo contacts, with those matching the report's focus areas first."""
    wanted = set(focus) or {"general"}
    return sorted(DEMO_DOCTORS, key=lambda doctor: -len(wanted & set(doctor["specialties"])))
