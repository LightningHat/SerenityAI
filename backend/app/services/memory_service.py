import json
import logging
from datetime import datetime, timezone, timedelta
from typing import List, Dict, Optional, Any, Tuple
from backend.app.core.config import settings
from backend.app.services.groq_client import make_client

logger = logging.getLogger(__name__)

EXTRACTION_SYSTEM_PROMPT = """You are a semantic memory and event extraction engine for an AI wellbeing companion.
Analyze the user's message and extract:
1. Long-Term Memories about the user: facts, preferences, goals, milestones, important people, and meaningful feelings or plans (e.g. "I love reading sci-fi", "My sister Sarah is visiting", "I am preparing for an interview").
2. Future Events or Deadlines with dates/times (e.g. "I have my placement interview Friday at 11 AM", "Doctor appointment tomorrow at 3pm").

Rules:
- ALWAYS return at least one memory whenever the message reveals a personal fact, plan, goal, preference, feeling, milestone, or person — even if it also mentions a future event.
- A message describing an upcoming event should usually produce BOTH an event and a memory about the user's situation and feelings.
- Each memory content must be a clear third-person statement starting with "User", under 30 words.
- memory.type must be one of: fact, preference, goal, person, milestone.
- importance must be between 0.1 and 1.0.
- Only return empty lists when the message contains no personal information at all (e.g. "hello").

You MUST return ONLY a JSON object with this exact structure:
{
  "memories": [
    {
      "type": "fact",
      "content": "Description of the memory",
      "importance": 0.8
    }
  ],
  "events": [
    {
      "title": "Placement interview",
      "approximate_date_str": "Friday at 11:00 AM",
      "relative_hours_from_now": 48
    }
  ]
}

Example input: "I have my placement interview on Friday at 11 AM. I am feeling really nervous."
Example output:
{
  "memories": [
    {
      "type": "goal",
      "content": "User has a placement interview on Friday at 11 AM and feels nervous about it.",
      "importance": 0.9
    }
  ],
  "events": [
    {
      "title": "Placement interview",
      "approximate_date_str": "Friday at 11:00 AM",
      "relative_hours_from_now": 48
    }
  ]
}

If nothing meaningful is present, return:
{"memories": [], "events": []}
"""

class MemoryService:
    def __init__(self):
        self.client = make_client()

    def extract_memories_and_events(self, user_message: str) -> Dict[str, Any]:
        """Extracts structured memories and events from user text using LLM."""
        if not self.client or len(user_message.strip().split()) < 3:
            return {"memories": [], "events": []}

        options = {"reasoning_effort": "low"} if "gpt-oss" in settings.GROQ_MEMORY_MODEL else {}
        try:
            completion = self.client.chat.completions.create(
                # The smaller model has its own rate limit, so this background job does
                # not use up the main model's budget and block the next spoken reply.
                model=settings.GROQ_MEMORY_MODEL,
                messages=[
                    {"role": "system", "content": EXTRACTION_SYSTEM_PROMPT},
                    {"role": "user", "content": f"User message: {user_message}"}
                ],
                response_format={"type": "json_object"},
                temperature=0.1,
                max_tokens=600,
                **options,
            )
            raw_json = (completion.choices[0].message.content or "{}").strip()
            data = json.loads(raw_json)
            return {
                "memories": data.get("memories", []),
                "events": data.get("events", [])
            }
        except Exception as e:
            logger.warning(f"Memory/Event extraction error: {e}")
            return {"memories": [], "events": []}

    def retrieve_relevant_memories(self, user_message: str, user_memories: List[Any], top_k: int = 5) -> List[str]:
        """Simple keyword and importance-weighted memory retriever."""
        if not user_memories:
            return []

        user_words = set(user_message.lower().split())
        scored_memories = []

        for mem in user_memories:
            content = mem.content
            content_words = set(content.lower().split())
            overlap = len(user_words.intersection(content_words))
            score = (overlap * 2.0) + (getattr(mem, "importance", 1.0) * 1.5)
            scored_memories.append((score, content))

        # Sort by score descending
        scored_memories.sort(key=lambda x: x[0], reverse=True)
        return [content for _, content in scored_memories[:top_k]]

memory_service = MemoryService()
