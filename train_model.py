"""Trains the local voice emotion model from emotion_dataset.csv.

Accuracy is always measured on actors the model has never heard. A random split
would put the same voice in both halves and report a misleadingly high number.

    python train_model.py
"""
import json

import joblib
import numpy as np
import pandas as pd
from sklearn.metrics import classification_report
from sklearn.model_selection import GroupKFold

from backend.app.ml.voice_features import feature_vector
from backend.app.ml.voice_model import MODEL_VERSION, build_model

META = ["clip", "actor", "mic", "is_reference", "emotion"]
CUTOFFS = (0.0, 0.5, 0.6, 0.7, 0.8)


def build_inputs(data: pd.DataFrame, names: list) -> np.ndarray:
    """The same vectors the app builds. Reference clips stand in for voice calibration."""
    X = []
    baselines = {
        key: group[names].mean().to_dict()
        for key, group in data[data["is_reference"]].groupby(["actor", "mic"])
    }
    for row in data.to_dict("records"):
        X.append(feature_vector(row, baselines[(row["actor"], row["mic"])], names))
    return np.stack(X)


def main() -> None:
    data = pd.read_csv("emotion_dataset.csv")
    if data.duplicated(["clip", "mic"]).any():
        raise SystemExit("emotion_dataset.csv has duplicate clips; run prepare_dataset.py again.")
    names = [column for column in data.columns if column not in META]
    X = build_inputs(data, names)
    y = data["emotion"].to_numpy()
    actors = data["actor"].to_numpy()

    classes = np.unique(y)
    probabilities = np.zeros((len(y), len(classes)))
    for train, test in GroupKFold(8).split(X, y, actors):
        probabilities[test] = build_model().fit(X[train], y[train]).predict_proba(X[test])
    predicted = classes[probabilities.argmax(axis=1)]
    confidence = probabilities.max(axis=1)
    correct = predicted == y

    # Reference clips were used for calibration, so they are not scored.
    unseen = ~data["is_reference"].to_numpy(dtype=bool)
    conditions = {
        "studio_microphone": unseen & (data["mic"] == 0).to_numpy(),
        "simulated_microphones": unseen & (data["mic"] > 0).to_numpy(),
    }
    metrics = {
        "version": MODEL_VERSION,
        "dataset": "RAVDESS speech (acted clips)",
        "method": "8-fold cross-validation; test actors never heard in training",
        "actors": int(len(np.unique(actors))),
    }
    for name, scored in conditions.items():
        print(f"\n=== {name.replace('_', ' ')}: {scored.sum()} clips, speakers never heard in training ===")
        metrics[name] = []
        for cutoff in CUTOFFS:
            answered = scored & (confidence >= cutoff)
            row = {
                "cutoff": cutoff,
                "answered": round(float(answered.sum() / scored.sum()), 3),
                "accuracy": round(float(correct[answered].mean()), 3),
            }
            metrics[name].append(row)
            print(f"cut-off {cutoff:.1f}: answers {row['answered']:.0%} of clips, {row['accuracy']:.0%} correct")
        print(classification_report(y[scored], predicted[scored]))

    bundle = {"version": MODEL_VERSION, "features": names, "model": build_model().fit(X, y)}
    joblib.dump(bundle, "models/voice_emotion.joblib", compress=3)
    with open("models/voice_emotion_metrics.json", "w", encoding="utf-8") as handle:
        json.dump(metrics, handle, indent=2)
    print("Saved models/voice_emotion.joblib")


if __name__ == "__main__":
    main()
