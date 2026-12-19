import os
from pathlib import Path
from pydantic_settings import BaseSettings
from dotenv import load_dotenv

load_dotenv()

# Project root: E:\91990\Serenity
BASE_DIR = Path(__file__).resolve().parent.parent.parent.parent

class Settings(BaseSettings):
    PROJECT_NAME: str = "Serenity 2.0"
    API_V1_STR: str = "/api"
    SECRET_KEY: str = os.getenv("SECRET_KEY", "serenity_super_secret_jwt_key_2026_change_in_production")
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7 days
    CORS_ORIGINS: str = os.getenv("CORS_ORIGINS", "*")

    # Database: Pure PostgreSQL async connection via asyncpg (configured via .env)
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL", 
        "postgresql+asyncpg://postgres:postgres@localhost:5432/serenity"
    )

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        # Normalize postgres:// or postgresql:// to postgresql+asyncpg://
        if self.DATABASE_URL.startswith("postgres://"):
            self.DATABASE_URL = self.DATABASE_URL.replace("postgres://", "postgresql+asyncpg://", 1)
        elif self.DATABASE_URL.startswith("postgresql://"):
            self.DATABASE_URL = self.DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://", 1)

    # Groq API configuration with available models
    GROQ_API_KEY: str = os.getenv("GROQ_API_KEY", "")
    GROQ_MODEL: str = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
    GROQ_FALLBACK_MODEL: str = "openai/gpt-oss-20b"
    # Background memory extraction. A separate, smaller model so it does not eat
    # into the main model's per-minute limit on free Groq keys.
    GROQ_MEMORY_MODEL: str = os.getenv("GROQ_MEMORY_MODEL", "openai/gpt-oss-20b")
    GROQ_WHISPER_MODEL: str = os.getenv("GROQ_WHISPER_MODEL", "whisper-large-v3-turbo")
    GROQ_TTS_MODEL: str = "canopylabs/orpheus-v1-english"
    GROQ_TTS_VOICE: str = "hannah"

    # ML Model paths
    VOICE_MODEL_PATH: str = str(BASE_DIR / "models" / "voice_emotion.joblib")
    FACE_MODEL_PATH: str = str(BASE_DIR / "models" / "face_emotion.onnx")
    # Readings below this confidence are shown as "unclear" instead of guessed.
    EMOTION_CUTOFF: float = 0.6
    AUDIO_UPLOAD_DIR: str = str(BASE_DIR / "uploads")
    MAX_AUDIO_UPLOAD_BYTES: int = 12 * 1024 * 1024
    MAX_FACE_UPLOAD_BYTES: int = 200 * 1024
    MAX_PHOTO_UPLOAD_BYTES: int = 2 * 1024 * 1024

    # Notification & Quiet Hours defaults
    DEFAULT_QUIET_START: str = "22:00"
    DEFAULT_QUIET_END: str = "07:00"
    MAX_NOTIFICATIONS_PER_DAY: int = 3

    class Config:
        case_sensitive = True

settings = Settings()
