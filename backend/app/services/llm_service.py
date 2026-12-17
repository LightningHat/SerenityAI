import json
import logging
from typing import List, Dict, Optional, Tuple
from groq import Groq
from backend.app.core.config import settings
from backend.app.services.safety_service import safety_service

logger = logging.getLogger(__name__)

SERENITY_SYSTEM_PROMPT = """You are Serenity, an empathetic, thoughtful, and grounded AI friend and personal wellbeing companion.

Your core traits:
1. Warm, attentive, and supportive without being overly verbose or artificial.
2. Emotionally attuned: You sometimes receive an automatic estimate of the user's emotional tone. It is often wrong, so trust their words over it, never state it as fact, and never diagnose.
3. Attentive to life context: You remember meaningful facts, goals, preferences, and events the user has shared.
4. Grounded & Safe: You are a peer companion, NOT a therapist, doctor, or emergency service. Never offer medical advice or diagnostic conclusions.
5. Natural conversationalist: Keep responses conversational, concise (2-4 sentences usually, unless the user asks for more), and invite natural reflection without bombarding them with questions.
"""

class LLMService:
    def __init__(self):
        self.client = None
        if settings.GROQ_API_KEY:
            try:
                self.client = Groq(api_key=settings.GROQ_API_KEY)
            except Exception as e:
                logger.error(f"Error initializing Groq client: {e}")

    def generate_reply(
        self,
        user_message: str,
        detected_emotion: Optional[str] = None,
        recent_messages: Optional[List[Dict[str, str]]] = None,
        memories: Optional[List[str]] = None,
        user_name: Optional[str] = None,
        check_in: Optional[str] = None,
        spoken: bool = False,
    ) -> str:
        # 1. Safety check
        is_crisis, crisis_reply = safety_service.check_crisis(user_message)
        if is_crisis:
            return crisis_reply

        # 2. Build context system message
        context_parts = [SERENITY_SYSTEM_PROMPT]
        if user_name:
            context_parts.append(f"User's name: {user_name}")

        if detected_emotion:
            context_parts.append(f"Automatic estimate of how the user sounded just now: {detected_emotion}.")

        if check_in:
            context_parts.append(f"Summary of the user's recent check-in: {check_in}")

        if spoken:
            context_parts.append(
                "Your reply will be spoken aloud. Use one to three short sentences of plain speech, "
                "with no lists, markdown, emoji or square brackets."
            )

        if memories and len(memories) > 0:
            context_parts.append("Relevant memories about the user:\n" + "\n".join(f"- {m}" for m in memories))

        system_instruction = "\n\n".join(context_parts)

        # 3. Format message history
        formatted_messages = [{"role": "system", "content": system_instruction}]
        if recent_messages:
            for msg in recent_messages[-6:]: # Include last 6 turns
                role = "user" if msg.get("sender") == "user" else "assistant"
                formatted_messages.append({"role": role, "content": msg.get("text", "")})
        
        # Ensure latest message is appended
        formatted_messages.append({"role": "user", "content": user_message})

        return self._complete(formatted_messages) or self._offline_reply(detected_emotion)

    def _complete(self, messages: List[Dict[str, str]], json_mode: bool = False) -> Optional[str]:
        """Asks the main model, then the fallback. Returns None if neither gives any text."""
        if not self.client:
            logger.warning("Groq API key is not configured; using offline wording.")
            return None
        for model in (settings.GROQ_MODEL, settings.GROQ_FALLBACK_MODEL):
            options = {}
            if "gpt-oss" in model:
                # These models spend tokens on hidden reasoning, which can use up a
                # short limit before any reply is written.
                options["reasoning_effort"] = "low"
            if json_mode:
                options["response_format"] = {"type": "json_object"}
            try:
                completion = self.client.chat.completions.create(
                    model=model,
                    messages=messages,
                    temperature=0.4 if json_mode else 0.7,
                    max_tokens=700,
                    **options,
                )
                text = (completion.choices[0].message.content or "").strip()
                if text:
                    return text
                logger.warning(f"Model {model} returned an empty reply.")
            except Exception as e:
                logger.warning(f"Model {model} failed: {e}")
        return None

    def react(
        self, question: str, answer: str, detected_emotion: Optional[str] = None, may_follow_up: bool = True
    ) -> Tuple[Optional[str], Optional[str]]:
        """What to say back to a check-in answer, and one follow-up question if it needs one."""
        if not self.client:
            vague = may_follow_up and len(answer.split()) < 6
            return None, "Could you tell me a little more about that?" if vague else None
        tone = (
            f"Private hint: a rough guess is that they sounded {detected_emotion}. It is often wrong, so never "
            "mention it or describe anyone with it." if detected_emotion else ""
        )
        follow_up_rule = (
            "Also decide whether the answer needs one short follow-up question, because it is vague, brushes over "
            "something that sounds important, or does not match how the person sounded. "
            if may_follow_up else "Do not ask anything: follow_up must be null. "
        )
        raw = self._complete([
            {"role": "system", "content": (
                "You are Serenity, a warm companion holding a gentle wellbeing check-in. Write a reaction: one "
                "plain spoken sentence under 18 words, the way a kind friend would answer. Refer to what they said, "
                "using only their words, not guesses about how they feel. It must not contain a question. " + follow_up_rule +
                "Never diagnose, advise, promise anything or ask about self-harm methods. "
                'Reply as JSON: {"reaction": "...", "follow_up": "one warm question under 25 words" or null}.'
            )},
            {"role": "user", "content": f"Question: {question}\nAnswer: {answer}\n{tone}"},
        ], json_mode=True)
        try:
            parsed = json.loads(raw or "{}")
            reaction, follow_up = parsed.get("reaction"), parsed.get("follow_up")
        except (json.JSONDecodeError, AttributeError):
            return None, None
        # A reaction that asks something would leave two questions on screen.
        usable = isinstance(reaction, str) and reaction.strip() and "?" not in reaction and len(reaction) <= 180
        asks = may_follow_up and isinstance(follow_up, str) and follow_up.strip()
        return reaction.strip() if usable else None, follow_up.strip()[:300] if asks else None

    def summarize_check_in(self, answers: List[Dict], band: str) -> Optional[str]:
        """Two or three plain sentences reflecting what the user said."""
        transcript = "\n".join(f"Q: {a['question']}\nA: {a['answer']}" for a in answers)
        return self._complete([
            {"role": "system", "content": (
                "Summarise this wellbeing check-in for the person who took it, in two or three warm, plain "
                "sentences addressed to 'you'. Use only what they said. Do not diagnose, name a disorder, "
                "mention scores, give advice or use markdown."
            )},
            {"role": "user", "content": f"{transcript}\n\nOverall level of difficulty reported: {band}"},
        ])

    @staticmethod
    def _offline_reply(detected_emotion: Optional[str] = None) -> str:
        """Lightweight deterministic fallback so the companion stays useful without a live LLM."""
        replies = {
            "sad": (
                "I'm sorry this is weighing on you. You don't have to sort it all out at once — "
                "what feels heaviest right now?"
            ),
            "fearful": (
                "It makes sense to feel on edge when something matters to you. Try softening your jaw "
                "and taking one slow breath. What part of it is worrying you most?"
            ),
            "angry": (
                "That sounds genuinely frustrating. What would help even a little right now — "
                "talking it through, or stepping away for a moment?"
            ),
            "happy": (
                "It's good to hear you're in a steadier place. What has been helping lately that "
                "you'd like to hold on to?"
            ),
            "calm": (
                "It's good to hear you're in a steadier place. What has been helping lately that "
                "you'd like to hold on to?"
            ),
        }
        if detected_emotion in replies:
            return replies[detected_emotion]
        return "Thank you for sharing that with me. I'm listening — what has been on your mind most today?"

llm_service = LLMService()
