import logging
import os
from dataclasses import dataclass, field
from typing import Dict, Optional

import joblib
import numpy as np

from backend.app.core.config import settings
from backend.app.ml import face_model
from backend.app.ml.voice_features import SAMPLE_RATE, NotEnoughSpeech, load_audio
from backend.app.ml.voice_model import MODEL_VERSION, make_baseline, predict

logger = logging.getLogger(__name__)

UNCLEAR = "unclear"
# Below the cut-off but well ahead of chance (0.2): shown as "maybe", never stored or passed on.
LEANING_CUTOFF = 0.4


@dataclass
class EmotionReading:
    """One emotion estimate. `emotion` is "unclear" unless the model was confident."""
    emotion: str = UNCLEAR
    confidence: float = 0.0
    probabilities: Dict[str, float] = field(default_factory=dict)
    model_version: str = MODEL_VERSION

    @property
    def is_clear(self) -> bool:
        return self.emotion != UNCLEAR

    @property
    def leaning(self) -> Optional[str]:
        """The likeliest emotion when the model is not confident enough to name one."""
        if self.is_clear or self.confidence < LEANING_CUTOFF:
            return None
        return max(self.probabilities, key=self.probabilities.get)


def to_reading(probabilities: Dict[str, float], model_version: str = MODEL_VERSION) -> EmotionReading:
    emotion, confidence = max(probabilities.items(), key=lambda item: item[1])
    return EmotionReading(
        emotion=emotion if confidence >= settings.EMOTION_CUTOFF else UNCLEAR,
        confidence=round(confidence, 4),
        probabilities={label: round(p, 4) for label, p in probabilities.items()},
        model_version=model_version,
    )


class EmotionService:
    """Estimates emotion from the voice, and the face in video mode, on this machine.

    Nothing is sent to an outside service here.
    """

    def __init__(self):
        self.model_version = MODEL_VERSION
        self.bundle: Optional[dict] = None
        try:
            if os.path.exists(settings.VOICE_MODEL_PATH):
                bundle = joblib.load(settings.VOICE_MODEL_PATH)
                if bundle["version"] != MODEL_VERSION:
                    raise ValueError(f"expected {MODEL_VERSION}, found {bundle['version']}")
                self.bundle = bundle
            else:
                logger.error("Voice emotion model not found at %s; readings will be 'unclear'.", settings.VOICE_MODEL_PATH)
        except Exception as e:
            logger.error("Could not load the voice emotion model: %s", e)

        self.face_session = None
        try:
            import onnxruntime

            self.face_session = onnxruntime.InferenceSession(
                settings.FACE_MODEL_PATH, providers=["CPUExecutionProvider"]
            )
        except Exception as e:
            logger.error("Could not load the face emotion model; video sessions will use voice only: %s", e)

    def warm_up(self) -> None:
        """Runs the feature code once so the first real recording is not slow."""
        try:
            t = np.arange(SAMPLE_RATE * 2) / SAMPLE_RATE
            make_baseline(0.1 * np.sin(2 * np.pi * 150 * t) * (0.6 + 0.4 * np.sin(2 * np.pi * 4 * t)))
        except Exception as e:
            logger.warning("Voice analysis warm-up failed: %s", e)

    def calibrate(self, file_path: str) -> Dict[str, float]:
        """Measures a speaker's neutral voice. Raises NotEnoughSpeech if the clip is unusable."""
        return make_baseline(load_audio(file_path))

    def voice_probabilities(self, file_path: str, baseline: Optional[Dict[str, float]]) -> Dict[str, float]:
        """Probability per emotion, or an empty dict when there is nothing reliable to say."""
        if self.bundle is None or not baseline:
            return {}
        try:
            return predict(self.bundle, load_audio(file_path), baseline)
        except NotEnoughSpeech:
            return {}
        except Exception as e:
            logger.error("Voice emotion prediction failed: %s", e)
            return {}

    def face_scores(self, face: np.ndarray) -> Optional[Dict[str, float]]:
        if self.face_session is None:
            return None
        try:
            return face_model.face_scores(self.face_session, face)
        except Exception as e:
            logger.error("Face emotion prediction failed: %s", e)
            return None

    def read(
        self,
        file_path: str,
        baseline: Optional[Dict[str, float]],
        face: Optional[np.ndarray] = None,
        resting_face: Optional[Dict[str, float]] = None,
    ) -> EmotionReading:
        """Reads one turn. A face only refines a voice reading; it is never used alone."""
        voice = self.voice_probabilities(file_path, baseline)
        if not voice:
            return EmotionReading()
        scores = self.face_scores(face) if face is not None else None
        if scores is None:
            return to_reading(voice)
        combined = face_model.combine(voice, face_model.face_probabilities(scores, resting_face))
        return to_reading(combined, f"{MODEL_VERSION}+{face_model.MODEL_VERSION}")


emotion_service = EmotionService()
