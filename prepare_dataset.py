"""Turns RAVDESS speech clips into emotion_dataset.csv.

Download Audio_Speech_Actors_01-24.zip from https://zenodo.org/records/1188976
(CC BY-NC-SA 4.0, non-commercial), unpack it into ./dataset, then run:

    python prepare_dataset.py [dataset_folder]
"""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from joblib import Parallel, delayed
from scipy.signal import fftconvolve, firwin2

from backend.app.ml.voice_features import SAMPLE_RATE, NotEnoughSpeech, extract_features, load_audio

# Calm and neutral are one class: the acted clips are hard to tell apart even for
# people, and "neutral" does not overclaim how someone is doing.
EMOTIONS = {
    "01": "neutral",
    "02": "neutral",
    "03": "happy",
    "04": "sad",
    "05": "angry",
    "06": "fearful",
}


# RAVDESS was recorded in a studio. Each actor is also "heard" through this many
# random microphones and rooms, because users will not have the studio's.
SIMULATED_MICS = 2


def through_microphone(audio: np.ndarray, actor: int, mic: int) -> np.ndarray:
    """Applies one fixed tone colour, volume and background hiss per actor and microphone."""
    if mic == 0:
        return audio
    rng = np.random.default_rng([actor, mic])
    response = np.cumsum(rng.normal(0, 2.5, 7))
    bands = [0, 200, 600, 1500, 3000, 5000, SAMPLE_RATE / 2]
    colour = firwin2(257, bands, 10 ** ((response - response.mean()) / 20), fs=SAMPLE_RATE)
    volume = 10 ** (rng.uniform(-5, 20) / 20)
    hiss = rng.normal(0, 10 ** (rng.uniform(-72, -58) / 20), audio.size)
    return np.clip(fftconvolve(audio, colour, "same") * volume + hiss, -1, 1)


def clip_rows(path: Path) -> list:
    parts = path.stem.split("-")
    actor = int(parts[6])
    audio = load_audio(str(path))
    rows = []
    for mic in range(SIMULATED_MICS + 1):
        try:
            features = extract_features(through_microphone(audio, actor, mic))
        except NotEnoughSpeech as error:
            print(f"Skipping {path.name} (microphone {mic}): {error}")
            continue
        rows.append({
            "clip": path.stem,
            "actor": actor,
            "mic": mic,
            "is_reference": parts[2] == "01" and parts[5] == "01",
            "emotion": EMOTIONS[parts[2]],
            **{name: round(value, 4) for name, value in features.items()},
        })
    return rows


def main() -> None:
    root = Path(sys.argv[1] if len(sys.argv) > 1 else "dataset")
    paths, seen = [], set()
    for path in sorted(root.rglob("*.wav")):
        parts = path.stem.split("-")
        # The RAVDESS archive can contain every clip twice. Duplicates leak test
        # clips into training and inflate accuracy, so each file name counts once.
        if len(parts) != 7 or path.name in seen or parts[2] not in EMOTIONS:
            continue
        seen.add(path.name)
        paths.append(path)

    results = Parallel(n_jobs=-1)(delayed(clip_rows)(path) for path in paths)
    rows = [row for result in results for row in result]
    if not rows:
        sys.exit(f"No RAVDESS .wav files found in {root.resolve()}")
    data = pd.DataFrame(rows)
    data.to_csv("emotion_dataset.csv", index=False)
    print(f"Saved {data['clip'].nunique()} clips from {data['actor'].nunique()} actors, "
          f"each through {SIMULATED_MICS + 1} microphones")
    print(data[data["mic"] == 0]["emotion"].value_counts().to_string())


if __name__ == "__main__":
    main()
