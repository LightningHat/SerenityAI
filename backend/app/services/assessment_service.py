"""The guided check-in: its questions, scoring and report.

The four scale questions are the PHQ-4, a short public screen for anxiety and low
mood. The score is plain arithmetic on the user's own answers. Detected emotions
are shown next to it for context and never change it.
"""
import re
from typing import Dict, List, Optional

SCALE_OPTIONS = ["Not at all", "Several days", "More than half the days", "Nearly every day"]
SCALE_INTRO = "Over the last two weeks, how often have you been bothered by "
SCALE_AGAIN = "In those same two weeks, how often have you been bothered by "

STEPS: List[Dict] = [
    {"key": "open", "kind": "open",
     "prompt": "Hi {name}, it's good to see you. Settle in, there's no rush and no wrong answer here. How have things been for you lately?"},
    {"key": "nervous", "kind": "scale", "scale": "anxiety",
     "prompt": SCALE_INTRO + "feeling nervous, anxious or on edge?"},
    {"key": "worry", "kind": "scale", "scale": "anxiety",
     "prompt": SCALE_AGAIN + "not being able to stop or control worrying?"},
    {"key": "low", "kind": "scale", "scale": "low_mood",
     "prompt": SCALE_AGAIN + "feeling down, depressed or hopeless?"},
    {"key": "interest", "kind": "scale", "scale": "low_mood",
     "prompt": SCALE_AGAIN + "having little interest or pleasure in doing things?"},
    {"key": "support", "kind": "open",
     "prompt": "Let's end on something that holds you up. What has helped lately, even a little, or who can you lean on?"},
]
STEP_KEYS = [step["key"] for step in STEPS]
FOLLOW_UP = "_follow_up"

# Said before a question, so the check-in feels like a conversation rather than a form.
THANKS = "Thank you for telling me that."
BEFORE_SCALE = "I'd like to understand the last couple of weeks a bit better, so here are four short ones."
SCALE_REACTIONS = [
    ["That's good to hear.", "Okay, that's one less thing to carry."],
    ["That makes sense, thank you.", "Thanks for being honest about that."],
    ["That sounds tiring. Thank you for telling me.", "That's a lot of days to feel that way."],
    ["That's a lot to carry. I'm glad you told me.", "Thank you for trusting me with that."],
]
CLOSING = ("Thank you for sharing all of this with me. Let's take a few slow breaths together, "
           "and then, if you'd like, we'll take a picture to remember today.")
NOTABLE_SUBSCORE = 3


def base_step(key: str) -> Dict:
    return STEPS[STEP_KEYS.index(key.removesuffix(FOLLOW_UP))]


def step_number(key: str) -> int:
    return STEP_KEYS.index(key.removesuffix(FOLLOW_UP)) + 1


def is_follow_up(key: str) -> bool:
    return key.endswith(FOLLOW_UP)


def next_step(key: str) -> Optional[Dict]:
    position = step_number(key)
    return STEPS[position] if position < len(STEPS) else None


def question_for(step: str, prompt: str) -> str:
    """The question on its own, without what was said before it."""
    return prompt if is_follow_up(step) or step == STEP_KEYS[0] else base_step(step)["prompt"]


def scale_reaction(step: str, value: int) -> str:
    return SCALE_REACTIONS[value][STEP_KEYS.index(step) % 2]


def parse_scale(text: str) -> Optional[int]:
    """Maps a spoken or typed answer to 0-3, or None when the user should tap one instead."""
    words = re.sub(r"[^a-z0-9 ]", " ", text.lower().replace("'", ""))
    words = re.sub(r"\s+", " ", words).strip()
    if re.search(r"\b(not|isnt|wasnt|dont|hardly|barely) (really |quite |nearly |almost )?(every ?day|all the time|always|most days|more than|several)\b", words):
        return None
    patterns = [
        r"\b(not at all|never|not once|zero days)\b",
        r"\b(several days|some days|a few days|a couple of days|once or twice)\b",
        r"\b(more than half|over half|most days|most of the days)\b",
        r"\b(nearly every ?day|almost every ?day|every ?day|every single day|all the time|always)\b",
    ]
    matches = [value for value, pattern in enumerate(patterns) if re.search(pattern, words)]
    return matches[0] if len(matches) == 1 else None


def band_for(score: int) -> str:
    if score <= 2:
        return "minimal"
    if score <= 5:
        return "mild"
    if score <= 8:
        return "moderate"
    return "severe"


def build_report(answers: List[Dict], summary: Optional[str]) -> Dict:
    subscores = {"anxiety": 0, "low_mood": 0}
    for answer in answers:
        if answer.get("value") is not None:
            subscores[base_step(answer["step"])["scale"]] += answer["value"]
    score = sum(subscores.values())
    band = band_for(score)
    focus = [name for name, value in subscores.items() if value >= NOTABLE_SUBSCORE]

    steps = []
    if band == "severe":
        steps.append("Please consider speaking to a mental health professional or your doctor in the next few days.")
        steps.append("If things feel too heavy right now, Tele-MANAS (14416) is free and open 24/7 in India. "
                     "Elsewhere, findahelpline.com lists local lines.")
    elif band == "moderate":
        steps.append("Talking to a counsellor or your doctor could help. You don't need to wait for things to get worse.")
    elif focus:
        steps.append("One area stood out. If it carries on for another two weeks, consider talking to a professional.")
    if "anxiety" in focus:
        steps.append("When worry builds, try the box-breathing practice in Insights for a few minutes.")
    if "low_mood" in focus:
        steps.append("Pick one small thing you used to enjoy and give it ten minutes today, even if you don't feel like it.")
    if not steps:
        steps.append("Keep doing what has been helping, and check in again whenever something changes.")
    steps.append("Repeat this check-in in about two weeks to see whether anything has shifted.")

    return {
        "score": score,
        "max_score": 12,
        "band": band,
        "anxiety_score": subscores["anxiety"],
        "low_mood_score": subscores["low_mood"],
        "focus": focus,
        "summary": summary or "Thank you for taking the time to check in. Your answers are listed below.",
        "next_steps": steps,
        "emotions": [
            {"step": a["step"], "emotion": a["emotion"], "confidence": a["confidence"], "leaning": a.get("leaning")}
            for a in answers if a.get("emotion")
        ],
        "answers": [{"question": a["question"], "answer": a["answer"]} for a in answers],
    }
