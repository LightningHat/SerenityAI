"""Model definition and scoring for local voice emotion detection."""
from typing import Dict, List

import numpy as np
from sklearn.ensemble import ExtraTreesClassifier, VotingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC

from backend.app.ml.voice_features import (
    SAMPLE_RATE,
    NotEnoughSpeech,
    extract_features,
    feature_vector,
    trim_silence,
)

MODEL_VERSION = "voice_v3"
# Training clips are 3-4 seconds long, so longer turns are scored in similar windows.
WINDOW_SECONDS = 4.0


def build_model() -> VotingClassifier:
    return VotingClassifier(
        [
            ("svm", make_pipeline(StandardScaler(), SVC(C=3, probability=True, random_state=0))),
            ("trees", ExtraTreesClassifier(300, min_samples_leaf=2, random_state=0)),
            ("linear", make_pipeline(StandardScaler(), LogisticRegression(C=0.05, max_iter=2000))),
        ],
        voting="soft",
    )


def window_features(audio: np.ndarray) -> List[Dict[str, float]]:
    """Features for each window of speech. Raises NotEnoughSpeech if none is usable."""
    speech = trim_silence(np.asarray(audio, dtype=np.float32))
    count = max(1, round(speech.size / (WINDOW_SECONDS * SAMPLE_RATE)))
    rows = []
    for part in np.array_split(speech, count):
        try:
            rows.append(extract_features(part))
        except NotEnoughSpeech:
            continue
    if not rows:
        raise NotEnoughSpeech("The clip does not contain enough speech.")
    return rows


def make_baseline(audio: np.ndarray) -> Dict[str, float]:
    """Averages a neutral recording into the reference for one speaker."""
    rows = window_features(audio)
    return {name: float(np.mean([row[name] for row in rows])) for name in rows[0]}


def predict(bundle: dict, audio: np.ndarray, baseline: Dict[str, float]) -> Dict[str, float]:
    names = bundle["features"]
    X = np.stack([feature_vector(row, baseline, names) for row in window_features(audio)])
    probabilities = bundle["model"].predict_proba(X).mean(axis=0)
    return {str(label): float(p) for label, p in zip(bundle["model"].classes_, probabilities)}
