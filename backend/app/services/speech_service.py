import os
import re
import logging
from typing import List, Optional
from groq import Groq
from backend.app.core.config import settings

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
        self.groq_client = None
        if settings.GROQ_API_KEY:
            try:
                self.groq_client = Groq(api_key=settings.GROQ_API_KEY)
            except Exception as e:
                logger.error(f"Failed to initialize Groq client for speech: {e}")

    def transcribe_audio(self, file_path: str) -> str:
        """Transcribes speech from audio file with Groq Whisper fast cloud API."""
        if not os.path.exists(file_path) or os.path.getsize(file_path) < 1000:
            logger.warning("Audio file is empty or too short (<1KB). Skipping transcription.")
            return ""

        if not self.groq_client:
            logger.warning("Groq client not initialized; skipping transcription.")
            return ""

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
            except Exception as e:
                logger.warning(f"Groq Whisper attempt {attempt + 1} failed: {e}")
        logger.error("Groq Whisper transcription failed twice.")
        return ""

    def synthesize(self, text: str) -> Optional[bytes]:
        """Returns WAV audio, or None so the browser can use its own voice instead."""
        if not self.groq_client:
            return None
        try:
            response = self.groq_client.audio.speech.create(
                model=settings.GROQ_TTS_MODEL,
                voice=settings.GROQ_TTS_VOICE,
                input=text,
                response_format="wav",
            )
            return response.read()
        except Exception as e:
            logger.warning(f"Groq speech synthesis failed: {e}")
            return None

speech_service = SpeechService()
