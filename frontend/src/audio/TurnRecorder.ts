import captureWorkletUrl from './capture-worklet.js?url&no-inline';
import { toWav } from './wav';

/**
 * Browser "voice enhancement" is off on purpose: it reshapes loudness and tone,
 * which emotion detection relies on. Echo is not a problem because the microphone
 * is off while Serenity speaks.
 */
export const MIC_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

interface ListenOptions {
  /** Quiet time that ends the turn. */
  silenceMs?: number;
  onSpeechStart?: () => void;
}

const PRE_ROLL_MS = 400;
const START_MS = 120;
const MIN_SPEECH_MS = 500;
const MAX_TURN_MS = 60_000;

interface Turn {
  chunks: Float32Array[];
  bufferedMs: number;
  started: boolean;
  loudMs: number;
  speechMs: number;
  quietMs: number;
  turnMs: number;
  silenceMs: number;
  onSpeechStart?: () => void;
  resolve: (audio: Blob | null) => void;
}

/** Listens for one spoken turn at a time and ends it when the speaker goes quiet. */
export class TurnRecorder {
  private turn: Turn | null = null;
  private noiseDb = -60;
  private readonly context: AudioContext;
  private readonly stream: MediaStream;
  private readonly source: MediaStreamAudioSourceNode;
  private readonly node: AudioWorkletNode;

  static async create(context: AudioContext, stream: MediaStream): Promise<TurnRecorder> {
    await context.audioWorklet.addModule(captureWorkletUrl);
    return new TurnRecorder(context, stream);
  }

  private constructor(context: AudioContext, stream: MediaStream) {
    this.context = context;
    this.stream = stream;
    this.source = context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    this.node = new AudioWorkletNode(context, 'capture', { numberOfOutputs: 0 });
    this.node.port.onmessage = (event: MessageEvent<Float32Array>) => this.hear(event.data);
    this.source.connect(this.node);
    this.setMicrophone(false);
  }

  /** Resolves with the recording, or null if it was cancelled. */
  listen({ silenceMs = 1400, onSpeechStart }: ListenOptions = {}): Promise<Blob | null> {
    this.cancel();
    this.setMicrophone(true);
    return new Promise((resolve) => {
      this.turn = {
        chunks: [],
        bufferedMs: 0,
        started: false,
        loudMs: 0,
        speechMs: 0,
        quietMs: 0,
        turnMs: 0,
        silenceMs,
        onSpeechStart,
        resolve,
      };
    });
  }

  /** Ends the turn now and keeps what was said. */
  finish(): void {
    const turn = this.turn;
    if (!turn) {
      return;
    }
    this.turn = null;
    this.setMicrophone(false);
    if (!turn.started) {
      turn.resolve(null);
      return;
    }
    toWav(turn.chunks, this.context.sampleRate).then(turn.resolve, () => turn.resolve(null));
  }

  cancel(): void {
    const turn = this.turn;
    this.turn = null;
    this.setMicrophone(false);
    turn?.resolve(null);
  }

  close(): void {
    this.cancel();
    this.node.port.onmessage = null;
    this.source.disconnect();
    this.node.disconnect();
  }

  private setMicrophone(on: boolean): void {
    this.stream.getAudioTracks().forEach((track) => {
      track.enabled = on;
    });
  }

  private hear(samples: Float32Array): void {
    const turn = this.turn;
    if (!turn) {
      return;
    }
    const ms = (samples.length / this.context.sampleRate) * 1000;
    let sum = 0;
    for (const sample of samples) {
      sum += sample * sample;
    }
    const db = 10 * Math.log10(sum / samples.length + 1e-10);
    // Perfect silence comes from a microphone waking up or a noise-cancelling headset.
    // It says nothing about the room, but it still counts as a pause in speech.
    const digitalSilence = db < -95;
    if (digitalSilence && !turn.started) {
      return;
    }
    const loud = db > Math.max(this.noiseDb + 10, -55);
    if (digitalSilence) {
      // Keep the current estimate of the room's noise.
    } else if (!loud) {
      this.noiseDb += (db - this.noiseDb) * 0.02;
    } else if (!turn.started) {
      // A steady hum slowly becomes the new "quiet", so it cannot hold a turn open.
      this.noiseDb += (db - this.noiseDb) * 0.001;
    }

    turn.chunks.push(samples);
    turn.bufferedMs += ms;

    if (!turn.started) {
      turn.loudMs = loud ? turn.loudMs + ms : Math.max(0, turn.loudMs - ms);
      while (turn.bufferedMs > PRE_ROLL_MS) {
        const dropped = turn.chunks.shift();
        turn.bufferedMs -= ((dropped?.length ?? 0) / this.context.sampleRate) * 1000;
      }
      if (turn.loudMs >= START_MS) {
        turn.started = true;
        turn.onSpeechStart?.();
      }
      return;
    }

    turn.turnMs += ms;
    turn.quietMs = loud ? 0 : turn.quietMs + ms;
    turn.speechMs += loud ? ms : 0;
    if (turn.quietMs >= turn.silenceMs) {
      if (turn.speechMs < MIN_SPEECH_MS) {
        // A cough or a knock: keep listening.
        Object.assign(turn, { chunks: [], bufferedMs: 0, started: false, loudMs: 0, speechMs: 0, quietMs: 0, turnMs: 0 });
      } else {
        this.finish();
      }
    } else if (turn.turnMs >= MAX_TURN_MS) {
      this.finish();
    }
  }
}
