"""Voice features shared by training (train_model.py) and the running app.

Everything is computed locally with librosa/numpy. Keep this module the single
source of truth: a feature computed differently at inference time than at
training time silently ruins accuracy.

Groups:
  pitch      how high the voice is, how much it moves
  amplitude  how loud it is, how much loudness varies
  tone       MFCC timbre shape
  throw      projection and pace: high-frequency energy, loudness peaks, syllable rate
"""
from typing import Dict, List

import librosa
import numpy as np

SAMPLE_RATE = 16000
FRAME = 1024
HOP = 256
N_MFCC = 13
MIN_SPEECH_SECONDS = 0.8
EPS = 1e-8


class NotEnoughSpeech(ValueError):
    """The clip is silent or too short to say anything about."""


def load_audio(path: str) -> np.ndarray:
    audio, _ = librosa.load(path, sr=SAMPLE_RATE, mono=True)
    return audio


def trim_silence(audio: np.ndarray) -> np.ndarray:
    if audio.size < FRAME or float(np.max(np.abs(audio))) < 1e-4:
        raise NotEnoughSpeech("The clip is silent.")
    trimmed, _ = librosa.effects.trim(audio, top_db=30, frame_length=FRAME, hop_length=HOP)
    if trimmed.size < MIN_SPEECH_SECONDS * SAMPLE_RATE:
        raise NotEnoughSpeech("The clip does not contain enough speech.")
    return trimmed


def extract_features(audio: np.ndarray) -> Dict[str, float]:
    """Returns features on log-like scales, so a speaker's baseline can be subtracted."""
    audio = trim_silence(np.asarray(audio, dtype=np.float32))
    features: Dict[str, float] = {}

    spectrum = np.abs(librosa.stft(audio, n_fft=FRAME, hop_length=HOP))
    power = spectrum ** 2
    rms = librosa.feature.rms(S=spectrum, frame_length=FRAME)[0]
    rms_db = 20 * np.log10(rms + EPS)
    loud = rms_db > (np.percentile(rms_db, 95) - 25)
    if loud.sum() < 8:
        raise NotEnoughSpeech("The clip does not contain enough speech.")

    # Pitch, in semitones so differences mean the same thing for every voice.
    f0 = librosa.yin(audio, fmin=65, fmax=500, sr=SAMPLE_RATE, frame_length=FRAME, hop_length=HOP)
    n = min(len(f0), len(loud))
    flatness = librosa.feature.spectral_flatness(S=spectrum)[0]
    voiced = loud[:n] & (flatness[:n] < 0.1) & (f0[:n] > 70) & (f0[:n] < 480)
    semitones = 12 * np.log2(f0[:n][voiced] / 55.0) if voiced.sum() >= 5 else np.zeros(1)
    features["pitch_mean"] = float(np.mean(semitones))
    features["pitch_median"] = float(np.median(semitones))
    features["pitch_std"] = float(np.std(semitones))
    features["pitch_range"] = float(np.percentile(semitones, 95) - np.percentile(semitones, 5))
    features["pitch_high"] = float(np.percentile(semitones, 90))
    features["pitch_movement"] = float(np.mean(np.abs(np.diff(semitones)))) if semitones.size > 1 else 0.0
    features["voiced_ratio"] = float(voiced.sum() / max(1, loud.sum()))

    # Amplitude, in dB.
    speech_db = rms_db[loud]
    features["amp_mean"] = float(np.mean(speech_db))
    features["amp_std"] = float(np.std(speech_db))
    features["amp_peak"] = float(np.percentile(speech_db, 95))
    features["amp_range"] = float(np.percentile(speech_db, 95) - np.percentile(speech_db, 10))

    # Throw: projection (energy pushed into higher frequencies) and pace.
    freqs = librosa.fft_frequencies(sr=SAMPLE_RATE, n_fft=FRAME)
    speech_power = power[:, loud].mean(axis=1)
    low = speech_power[(freqs >= 50) & (freqs < 1000)].sum()
    high = speech_power[(freqs >= 1000) & (freqs < 5000)].sum()
    features["throw_high_low"] = float(10 * np.log10((high + EPS) / (low + EPS)))
    centroid = librosa.feature.spectral_centroid(S=spectrum, sr=SAMPLE_RATE)[0][loud]
    features["throw_centroid"] = float(np.log(np.mean(centroid) + 1))
    features["throw_centroid_std"] = float(np.log(np.std(centroid) + 1))
    rolloff = librosa.feature.spectral_rolloff(S=spectrum, sr=SAMPLE_RATE)[0][loud]
    features["throw_rolloff"] = float(np.log(np.mean(rolloff) + 1))
    features["throw_attack"] = float(np.percentile(np.abs(np.diff(rms_db)), 90))
    onsets = librosa.onset.onset_detect(y=audio, sr=SAMPLE_RATE, hop_length=HOP)
    features["throw_pace"] = float(len(onsets) / (audio.size / SAMPLE_RATE))
    features["throw_pauses"] = float(1.0 - loud.mean())

    # Tone. MFCC 1 is dropped because it only repeats loudness.
    mel = librosa.feature.melspectrogram(S=power, sr=SAMPLE_RATE, n_mels=40)
    mfcc = librosa.feature.mfcc(S=librosa.power_to_db(mel), n_mfcc=N_MFCC)[:, loud]
    for i in range(1, N_MFCC):
        features[f"tone_mfcc_{i + 1}"] = float(np.mean(mfcc[i]))
        features[f"tone_mfcc_{i + 1}_std"] = float(np.std(mfcc[i]))
    return features


# How loud a recording is overall depends on the microphone, so only the change
# from the speaker's own baseline is used for these.
RELATIVE_ONLY = {"amp_mean", "amp_peak"}


def feature_vector(features: Dict[str, float], baseline: Dict[str, float], names: List[str]) -> np.ndarray:
    """Absolute features followed by every feature's change from the speaker's neutral voice."""
    absolute = np.array([features[name] for name in names if name not in RELATIVE_ONLY])
    change = np.array([features[name] - baseline[name] for name in names])
    return np.concatenate([absolute, change])
