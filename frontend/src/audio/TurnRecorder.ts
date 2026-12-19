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
/** Loudness is judged over short frames. The worklet's 128-sample blocks (under 3 ms) are
 * shorter than one cycle of a low voice, so judging them one by one flickers mid-word. */
const FRAME_MS = 20;
const START_MS = 120;
/** Shorter than this is a cough or a knock. "Yes" and "no" are longer. */
const MIN_SPEECH_MS = 250;
const MAX_TURN_MS = 60_000;
/** The quietest level that can start a turn. Microphones without gain control can be very quiet. */
const START_FLOOR_DB = -62;
/** Anything quieter than this is not speech, whatever else is going on. */
const SPEECH_FLOOR_DB = -70;
/** Once speaking, sound this far below the speaker's own level counts as a pause, so a
 * fan, a TV or a noisy room cannot hold the turn open forever. */
const PAUSE_BELOW_SPEECH_DB = 12;

interface Turn {
  /** Everything heard since listening began (up to MAX_TURN_MS), so "Send now" never loses speech. */
  chunks: Float32Array[];
  bufferedMs: number;
  started: boolean;
  loudMs: number;
  speechMs: number;
  quietMs: number;
  turnMs: number;
  silenceMs: number;
  /** The speaker's typical level in this turn. */
  speechDb: number;
  /** The loudest frame heard, to tell real sound from a dead or muted microphone. */
  peakDb: number;
  onSpeechStart?: () => void;
  resolve: (audio: Blob | null) => void;
}

/** Listens for one spoken turn at a time and ends it when the speaker goes quiet. */
export class TurnRecorder {
  private turn: Turn | null = null;
  private noiseDb = -60;
  private frameSum = 0;
  private frameCount = 0;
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
    this.frameSum = 0;
    this.frameCount = 0;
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
        speechDb: -100,
        peakDb: -100,
        onSpeechStart,
        resolve,
      };
    });
  }

  /**
   * Ends the turn now and keeps what was said. Returns false if nothing but silence
   * was heard, so the caller can say so instead of appearing to ignore the button.
   */
  finish(): boolean {
    const turn = this.turn;
    if (!turn) {
      return false;
    }
    this.turn = null;
    this.setMicrophone(false);
    // Speech too quiet to start a turn on its own is still sent when the user asks.
    const heardSomething =
      turn.started ||
      (turn.bufferedMs >= MIN_SPEECH_MS && turn.peakDb > Math.max(SPEECH_FLOOR_DB, this.noiseDb + 6));
    if (!heardSomething) {
      turn.resolve(null);
      return false;
    }
    toWav(turn.chunks, this.context.sampleRate).then(turn.resolve, () => turn.resolve(null));
    return true;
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
    const rate = this.context.sampleRate;
    turn.chunks.push(samples);
    turn.bufferedMs += (samples.length / rate) * 1000;
    // Keep at most one turn's worth while waiting, so a long silence cannot use up memory.
    this.trim(turn, turn.started ? Infinity : MAX_TURN_MS);

    for (const sample of samples) {
      this.frameSum += sample * sample;
    }
    this.frameCount += samples.length;
    if (this.frameCount < (rate * FRAME_MS) / 1000) {
      return;
    }
    const db = 10 * Math.log10(this.frameSum / this.frameCount + 1e-10);
    const ms = (this.frameCount / rate) * 1000;
    this.frameSum = 0;
    this.frameCount = 0;
    this.judge(turn, db, ms);
  }

  private judge(turn: Turn, db: number, ms: number): void {
    // Perfect silence comes from a microphone waking up or a noise-cancelling headset.
    // It says nothing about the room, but it still counts as a pause in speech.
    const digitalSilence = db < -95;
    turn.peakDb = Math.max(turn.peakDb, db);

    if (!turn.started) {
      if (digitalSilence) {
        return;
      }
      const loud = db > Math.max(this.noiseDb + 10, START_FLOOR_DB);
      if (!loud) {
        this.noiseDb += (db - this.noiseDb) * 0.05;
      } else {
        // A steady hum slowly becomes the new "quiet", so it cannot start turns forever.
        this.noiseDb += (db - this.noiseDb) * 0.005;
      }
      turn.loudMs = loud ? turn.loudMs + ms : Math.max(0, turn.loudMs - ms);
      if (turn.loudMs >= START_MS) {
        turn.started = true;
        turn.speechDb = db;
        this.trim(turn, PRE_ROLL_MS);
        turn.onSpeechStart?.();
      }
      return;
    }

    // While someone is speaking the room's noise estimate stays put; letting quieter
    // syllables raise it used to make the speech itself count as "noise".
    const voiced =
      !digitalSilence &&
      db > Math.max(this.noiseDb + 6, turn.speechDb - PAUSE_BELOW_SPEECH_DB, SPEECH_FLOOR_DB);
    if (voiced) {
      turn.speechDb += (db - turn.speechDb) * (db > turn.speechDb ? 0.1 : 0.02);
    }
    turn.turnMs += ms;
    turn.quietMs = voiced ? 0 : turn.quietMs + ms;
    turn.speechMs += voiced ? ms : 0;
    if (turn.quietMs >= turn.silenceMs) {
      if (turn.speechMs < MIN_SPEECH_MS) {
        // A cough or a knock: keep listening.
        Object.assign(turn, { started: false, loudMs: 0, speechMs: 0, quietMs: 0, turnMs: 0, speechDb: -100 });
        this.trim(turn, PRE_ROLL_MS);
      } else {
        this.finish();
      }
    } else if (turn.turnMs >= MAX_TURN_MS) {
      this.finish();
    }
  }

  /** Drops the oldest audio until at most `keepMs` is left. */
  private trim(turn: Turn, keepMs: number): void {
    const rate = this.context.sampleRate;
    while (turn.bufferedMs > keepMs && turn.chunks.length > 1) {
      const dropped = turn.chunks.shift();
      turn.bufferedMs -= ((dropped?.length ?? 0) / rate) * 1000;
    }
  }
}
