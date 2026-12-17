"""Measures voice, face and combined emotion accuracy on RAVDESS videos.

Needs emotion_dataset.csv plus the "Video_Speech_Actor_XX" files from
https://zenodo.org/records/1188976, unzipped into one folder. Face crops are cached,
so the videos can be deleted afterwards. Extra packages, not needed by the app:

    pip install opencv-python-headless mediapipe
    python scripts/evaluate_emotion.py <videos folder> <folder for face crops>
"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.app.core.config import settings
from backend.app.ml import face_model
from backend.app.ml.voice_model import build_model
from train_model import META, build_inputs

# A snapshot can land anywhere in a turn, so each clip is scored at several moments.
MOMENTS = (0.3, 0.4, 0.5, 0.6, 0.7)
CUTOFFS = (0.0, 0.5, 0.6, 0.7)
WEIGHTS = (0.0, 0.2, 0.3, 0.35, 0.4, 0.5, 0.6)


def save_crops(videos: Path, crops: Path) -> None:
    """Cuts faces out the way the browser does: same detector, same margins."""
    import cv2
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision

    model = (ROOT / "frontend/public/face/face_detector.tflite").read_bytes()
    detector = vision.FaceDetector.create_from_options(
        vision.FaceDetectorOptions(base_options=BaseOptions(model_asset_buffer=model))
    )
    for path in sorted(videos.rglob("01-01-*.mp4")):
        if path.stem.split("-")[2] in ("07", "08"):
            continue  # disgust and surprise
        video = cv2.VideoCapture(str(path))
        frames = int(video.get(cv2.CAP_PROP_FRAME_COUNT))
        for index, moment in enumerate(MOMENTS):
            target = crops / f"03{path.stem[2:]}_{index}.jpg"
            if target.exists():
                continue
            video.set(cv2.CAP_PROP_POS_FRAMES, int(frames * moment))
            ok, frame = video.read()
            if not ok:
                continue
            frame = cv2.resize(frame, (640, 360))
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            found = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)).detections
            if not found:
                continue
            box = max((d.bounding_box for d in found), key=lambda b: b.width)
            side = round(max(box.width, box.height) * 1.25)
            left = round(box.origin_x + box.width / 2 - side / 2)
            top = round(box.origin_y + box.height * 0.45 - side / 2)
            padded = cv2.copyMakeBorder(frame, side, side, side, side, cv2.BORDER_REPLICATE)
            crop = padded[top + side:top + 2 * side, left + side:left + 2 * side]
            cv2.imwrite(str(target), cv2.resize(crop, (224, 224), interpolation=cv2.INTER_AREA))
        video.release()


def main(videos: Path, crops: Path) -> None:
    import onnxruntime

    crops.mkdir(parents=True, exist_ok=True)
    if videos.exists():
        save_crops(videos, crops)
    session = onnxruntime.InferenceSession(settings.FACE_MODEL_PATH, providers=["CPUExecutionProvider"])
    faces = {
        path.stem: face_model.face_scores(session, face_model.decode_face(path.read_bytes()))
        for path in sorted(crops.glob("*.jpg"))
    }
    if not faces:
        raise SystemExit("No face crops found.")

    # Voice predictions always come from a model that never heard the actor.
    data = pd.read_csv(ROOT / "emotion_dataset.csv")
    names = [column for column in data.columns if column not in META]
    X, y, actors = build_inputs(data, names), data["emotion"].to_numpy(), data["actor"].to_numpy()
    labels = list(np.unique(y))
    voice = np.zeros((len(y), len(labels)))
    for train, test in GroupKFold(8).split(X, y, actors):
        voice[test] = build_model().fit(X[train], y[train]).predict_proba(X[test])

    # One picture of each actor's resting face, as taken during calibration.
    resting = {}
    for row in data[data["is_reference"]].to_dict("records"):
        if f"{row['clip']}_2" in faces:
            resting.setdefault(row["actor"], faces[f"{row['clip']}_2"])

    results = {"dataset": "RAVDESS speech videos (acted clips)", "actors": len(resting), "face_weight": face_model.FACE_WEIGHT}
    for condition, mics in (("studio_microphone", {0}), ("simulated_microphones", {1, 2})):
        rows = [
            (row["actor"], labels.index(row["emotion"]), voice[i], faces[key])
            for i, row in enumerate(data.to_dict("records"))
            if row["mic"] in mics and not row["is_reference"] and row["actor"] in resting
            for key in (f"{row['clip']}_{m}" for m in range(len(MOMENTS)))
            if key in faces
        ]
        who = np.array([row[0] for row in rows])
        truth = np.array([row[1] for row in rows])
        V = np.stack([row[2] for row in rows])
        F = np.stack([
            [face_model.face_probabilities(scores, resting[actor])[label] for label in labels]
            for actor, _, _, scores in rows
        ])
        # For each actor, the face weight is picked using only the other actors.
        held_out = np.zeros_like(V)
        for actor in np.unique(who):
            others = who != actor
            loss = [
                -np.log(((1 - w) * V + w * F)[others, truth[others]] + 1e-9).mean() for w in WEIGHTS
            ]
            weight = WEIGHTS[int(np.argmin(loss))]
            held_out[~others] = ((1 - weight) * V + weight * F)[~others]
        app = (1 - face_model.FACE_WEIGHT) * V + face_model.FACE_WEIGHT * F

        print(f"\n=== {condition.replace('_', ' ')}: {len(rows)} snapshots, {len(np.unique(who))} actors ===")
        results[condition] = {}
        for name, p in (("voice", V), ("face", F), ("combined_held_out_weight", held_out), ("combined_app_weight", app)):
            correct, confidence = p.argmax(axis=1) == truth, p.max(axis=1)
            table = [
                {
                    "cutoff": cutoff,
                    "answered": round(float((confidence >= cutoff).mean()), 3),
                    "accuracy": round(float(correct[confidence >= cutoff].mean()), 3),
                }
                for cutoff in CUTOFFS
            ]
            results[condition][name] = table
            print(f"{name:26}" + "  ".join(f"{t['cutoff']:.1f}: {t['accuracy']:.0%} of {t['answered']:.0%}" for t in table))
        recall = {label: round(float((app.argmax(axis=1) == truth)[truth == i].mean()), 2) for i, label in enumerate(labels)}
        results[condition]["combined_recall"] = recall
        print("combined recall:", recall)

    (ROOT / "models/combined_emotion_metrics.json").write_text(json.dumps(results, indent=2), encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2]))
