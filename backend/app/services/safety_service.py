import re
from typing import Tuple, Optional

# Keywords and regex patterns for severe distress, self-harm, or crisis
CRISIS_PATTERNS = [
    r"\b(suicid\w*|kill(ing)? myself|want to die|wanna die|end my life|ending my life|harm(ing)? myself|self[- ]?harm|hurt(ing)? myself|no reason to live|don'?t want to (live|be here)|do not want to (live|be here)|better off dead|end it all|not worth living)\b",
    r"\b(overdose|hang myself|slit my wrists?|cut myself|take all my pills|jump off)\b",
]

CRISIS_RESPONSE = (
    "I hear how much pain you're in right now, and I care about your safety. "
    "Because I'm an AI companion and not a mental health professional or emergency service, "
    "please reach out to someone who can support you right now.\n\n"
    "India\n"
    "• Tele-MANAS: call 14416 (24/7, free, multiple Indian languages)\n"
    "• Kiran Mental Health Helpline: 1800-599-0019\n"
    "• Vandrevala Foundation: +91 99996 66555\n\n"
    "US & Canada\n"
    "• Suicide & Crisis Lifeline: call or text 988\n"
    "• Crisis Text Line: text HOME to 741741\n\n"
    "Elsewhere\n"
    "• findahelpline.com lists free, confidential helplines by country.\n\n"
    "If you are in immediate danger, please call your local emergency number (112 in India, 911 in the US) "
    "or go to the nearest emergency department. You don't have to carry this alone — please contact these "
    "trained counsellors or someone you trust."
)

class SafetyService:
    @staticmethod
    def check_crisis(text: str) -> Tuple[bool, Optional[str]]:
        """Detects high-risk distress signals and returns crisis response path."""
        text_lower = text.lower()
        for pattern in CRISIS_PATTERNS:
            if re.search(pattern, text_lower):
                return True, CRISIS_RESPONSE
        return False, None

    @staticmethod
    def get_system_disclaimer() -> str:
        return (
            "Serenity is an AI companion designed for emotional reflection and personal organization. "
            "Serenity is not a therapist, clinical tool, or crisis response system. "
            "Acoustic emotion signals are non-diagnostic indicators."
        )

safety_service = SafetyService()
