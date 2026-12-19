import os
import re
import logging
from typing import List, Optional
import groq
from backend.app.core.config import settings
from backend.app.services.groq_client import Breaker, GroqUnavailable, explain, make_client

logger = logging.getLogger(__name__)

# Orpheus rejects anything longer than this in one request.
MAX_TTS_CHARS = 200

def split_for_speech(text: str) -> List[str]:
    """Breaks a reply into sentence-sized pieces the speech model accepts."""
    # Square brackets are read as acting directions by the model, so drop them too.
    plain = re.sub(r"[*_#`>\[\]]", "", text)
    plain = re.sub(r"\s+", " ", plain).strip()
    chunks: List[str] = []
    current = ""
    for sentence in re.split(r"(?<=[.!?])\s+", plain):
        while len(sentence) > MAX_TTS_CHARS:
            cut = sentence.rfind(" ", 0, MAX_TTS_CHARS)
            cut = cut if cut > 0 else MAX_TTS_CHARS
            if current:
                chunks.append(current)
                current = ""
            chunks.append(sentence[:cut].strip())
            sentence = sentence[cut:].strip()
        if not sentence:
            continue
        if current and len(current) + 1 + len(sentence) > MAX_TTS_CHARS:
            chunks.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        chunks.append(current)
    return chunks

class SpeechService:
    def __init__(self):
        self.groq_client = make_client()
        # Speech is optional (the browser can speak instead), so after a failure
        # stop asking for a while rather than failing every sentence of every reply.
        self.tts_breaker = Breaker("Groq speech synthesis")

    def transcribe_audio(self, file_path: str) -> str:
        """Transcribes speech with Groq Whisper.

        Returns "" when the recording holds no words. Raises GroqUnavailable when
        Groq itself fails, so the user is told the real reason (for example a rate
        limit) instead of "I couldn't make out any words".
        """
        if not os.path.exists(file_path) or os.path.getsize(file_path) < 1000:
            logger.warning("Audio file is empty or too short (<1KB). Skipping transcription.")
            return ""

        if not self.groq_client:
            raise GroqUnavailable("GROQ_API_KEY is not set, so speech cannot be transcribed. Add it to .env and restart the backend.")

        last_error: Exception = RuntimeError("no attempt made")
        for attempt in range(2):
            try:
                with open(file_path, "rb") as audio_file:
                    transcription = self.groq_client.audio.transcriptions.create(
                        file=(os.path.basename(file_path), audio_file.read()),
                        model=settings.GROQ_WHISPER_MODEL,
                        language="en",
                        response_format="text"
                    )
                if isinstance(transcription, str):
                    return transcription.strip()
                return getattr(transcription, "text", "").strip()
            except (groq.RateLimitError, groq.AuthenticationError, groq.PermissionDeniedError, groq.BadRequestError) as e:
                # Asking again straight away cannot help these.
                logger.error(f"Groq Whisper failed: {e}")
                raise explain(e, "speech recognition")
            except Exception as e:
                last_error = e
                logger.warning(f"Groq Whisper attempt {attempt + 1} failed: {e}")
        logger.error("Groq Whisper transcription failed twice.")
        raise explain(last_error, "speech recognition")

    def synthesize(self, text: str) -> Optional[bytes]:
        """Returns WAV audio, or None so the browser can use its own voice instead."""
        if not self.groq_client or self.tts_breaker.open():
            return None
        try:
            response = self.groq_client.audio.speech.create(
                model=settings.GROQ_TTS_MODEL,
                voice=settings.GROQ_TTS_VOICE,
                input=text,
                response_format="wav",
            )
            return response.read()
        except groq.RateLimitError as e:
            wait = explain(e, "speech").retry_after
            self.tts_breaker.trip(max(wait or 0, 60), f"rate limit reached ({e})")
        except groq.APIStatusError as e:
            if e.status_code in (400, 401, 403, 404):
                # Usually the Orpheus terms have not been accepted in the Groq console.
                self.tts_breaker.trip(600, f"{e.status_code} {e}. If this mentions terms, accept them at "
                                      "https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english")
            else:
                self.tts_breaker.trip(30, str(e))
        except Exception as e:
            self.tts_breaker.trip(30, str(e))
        return None

speech_service = SpeechService()
