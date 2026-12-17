"""Local face emotion scoring, and how it is combined with the voice.

The network is HSEmotion's EfficientNet-B0 (enet_b0_8_best_afew, Apache-2.0):
https://github.com/av-savchenko/face-emotion-recognition
"""
import io
from typing import Dict, List, Optional

import numpy as np
from PIL import Image

MODEL_VERSION = "face_v1"
INPUT_SIZE = 224
MAX_SIDE = 1024
MAX_PHOTO_SIDE = 4096

# Position of each of our emotions in the network's eight outputs. Contempt,
# disgust and surprise are left out because the voice model does not know them.
OUTPUTS = {"angry": 0, "fearful": 3, "happy": 4, "neutral": 5, "sad": 6}

# Chosen with scripts/evaluate_emotion.py on people the voice model had not heard.
FACE_WEIGHT = 0.35
RESTING_SHARE = 0.5

# Used only for the live display, which reads faces without a voice. Faces rest most
# of the time, so neutral gets a head start. Averaged over five pictures this was right
# on 65% of acted clips, and on 83% of those scoring 0.7 or more.
LIVE_NEUTRAL_BONUS = 1.5

_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def decode_face(data: bytes) -> np.ndarray:
    """Turns a JPEG face crop into the network's input. Raises ValueError if it is not one."""
    try:
        image = Image.open(io.BytesIO(data), formats=["JPEG"])
        if max(image.size) > MAX_SIDE:
            raise ValueError("The face picture is too large.")
        pixels = np.asarray(image.convert("RGB").resize((INPUT_SIZE, INPUT_SIZE)), dtype=np.float32)
    except (OSError, SyntaxError) as error:
        raise ValueError("The face picture could not be read.") from error
    return ((pixels / 255 - _MEAN) / _STD).transpose(2, 0, 1)


def clean_photo(data: bytes) -> bytes:
    """Re-encodes a picture the user wants to keep, dropping hidden details such as location."""
    try:
        image = Image.open(io.BytesIO(data), formats=["JPEG"])
        if max(image.size) > MAX_PHOTO_SIDE:
            raise ValueError("That picture is too large.")
        image = image.convert("RGB")
        image.thumbnail((1280, 1280))
        output = io.BytesIO()
        image.save(output, "JPEG", quality=88, exif=b"")
        return output.getvalue()
    except (OSError, SyntaxError) as error:
        raise ValueError("The picture could not be read.") from error


def face_scores(session, face: np.ndarray) -> Dict[str, float]:
    """Raw network scores for our emotions."""
    output = session.run(None, {session.get_inputs()[0].name: face[None]})[0][0]
    return {label: float(output[index]) for label, index in OUTPUTS.items()}


def face_probabilities(scores: Dict[str, float], resting: Optional[Dict[str, float]]) -> Dict[str, float]:
    """Compares a face with the same person's resting face, when that is known."""
    labels: List[str] = list(scores)
    values = np.array([scores[label] - RESTING_SHARE * (resting[label] if resting else 0.0) for label in labels])
    values = np.exp(values - values.max())
    return {label: float(p) for label, p in zip(labels, values / values.sum())}


def live_probabilities(scores: Dict[str, float], resting: Optional[Dict[str, float]]) -> Dict[str, float]:
    """A single moment's expression, for the on-screen display."""
    return face_probabilities({**scores, "neutral": scores["neutral"] + LIVE_NEUTRAL_BONUS}, resting)


def combine(voice: Dict[str, float], face: Dict[str, float]) -> Dict[str, float]:
    """Weighted average. When voice and face disagree, no emotion is likely to pass the cut-off."""
    return {label: (1 - FACE_WEIGHT) * p + FACE_WEIGHT * face[label] for label, p in voice.items()}
