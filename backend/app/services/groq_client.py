"""One place to create Groq clients and to explain Groq failures.

Every call to Groq used to be wrapped in a bare `except Exception`, so a rate
limit, a rejected key or an unaccepted model licence all looked like "no words
were heard" or a generic canned reply. These helpers keep the real reason.
"""
import logging
import threading
import time
from typing import Optional

import groq
from groq import Groq

from backend.app.core.config import settings

logger = logging.getLogger(__name__)

# Fail fast instead of keeping the user waiting: the SDK's default is a 60 s
# timeout with two retries, which can hold one spoken turn for minutes when
# Groq is rate limiting.
TIMEOUT_SECONDS = 30
MAX_RETRIES = 1


class GroqUnavailable(Exception):
    """Groq refused or failed a request for a reason the user can act on."""

    def __init__(self, message: str, status_code: int = 503, retry_after: Optional[float] = None):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.retry_after = retry_after


def make_client() -> Optional[Groq]:
    if not settings.GROQ_API_KEY:
        return None
    try:
        return Groq(api_key=settings.GROQ_API_KEY, timeout=TIMEOUT_SECONDS, max_retries=MAX_RETRIES)
    except Exception as e:
        logger.error(f"Could not create a Groq client: {e}")
        return None


def _retry_after(error: Exception) -> Optional[float]:
    response = getattr(error, "response", None)
    value = response.headers.get("retry-after") if response is not None else None
    try:
        return float(value) if value else None
    except ValueError:
        return None


def explain(error: Exception, what: str) -> GroqUnavailable:
    """Turns a Groq SDK error into a message that says what to do about it."""
    if isinstance(error, groq.RateLimitError):
        wait = _retry_after(error)
        hint = f" Try again in about {int(wait) + 1} seconds." if wait else " Wait a minute and try again."
        return GroqUnavailable(
            f"Groq's rate limit for {what} was reached (free API keys have low per-minute and per-day limits).{hint}",
            429,
            wait,
        )
    if isinstance(error, groq.AuthenticationError):
        return GroqUnavailable(
            "Groq rejected the API key. Check GROQ_API_KEY in .env and restart the backend.", 503
        )
    if isinstance(error, groq.PermissionDeniedError):
        return GroqUnavailable(f"This Groq account is not allowed to use the model for {what}.", 503)
    if isinstance(error, (groq.APITimeoutError, groq.APIConnectionError)):
        return GroqUnavailable(f"Could not reach Groq for {what}. Check the server's internet connection.", 503)
    if isinstance(error, groq.APIStatusError):
        return GroqUnavailable(f"Groq could not handle {what} right now ({error.status_code}).", 503)
    return GroqUnavailable(f"Groq could not handle {what} right now.", 503)


class Breaker:
    """Stops calling a Groq feature for a while after it fails, so a missing licence
    or a used-up daily limit does not burn requests (and the shared rate limit) on
    every turn."""

    def __init__(self, name: str):
        self.name = name
        self._until = 0.0
        self._lock = threading.Lock()

    def open(self) -> bool:
        with self._lock:
            return time.monotonic() < self._until

    def trip(self, seconds: float, reason: str) -> None:
        with self._lock:
            self._until = time.monotonic() + seconds
        logger.warning(f"{self.name} paused for {int(seconds)} s: {reason}")

    def reset(self) -> None:
        with self._lock:
            self._until = 0.0
