/** Fetches one spoken piece. Null means the reply is finished. */
export type FetchPiece = (index: number) => Promise<Blob | null>;

/** Plays Serenity's replies, falling back to the browser's own voice. */
export class Speaker {
  private readonly context: AudioContext;
  private readonly meter: AnalyserNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private browserTalking = false;
  private job = 0;
  private stopCurrent: (() => void) | null = null;
  private giveUp: (() => void) | null = null;

  constructor(context: AudioContext) {
    this.context = context;
    this.meter = context.createAnalyser();
    this.meter.fftSize = 512;
    this.meter.connect(context.destination);
    this.samples = new Float32Array(this.meter.fftSize);
  }

  /** How loud the voice is right now, from 0 to 1. The companion's glow follows it. */
  level(): number {
    if (this.browserTalking) {
      // The browser's own voice cannot be measured, so pulse at about the pace of speech.
      const time = performance.now() / 1000;
      return 0.35 + 0.2 * Math.sin(time * 9) + 0.12 * Math.sin(time * 23);
    }
    this.meter.getFloatTimeDomainData(this.samples);
    const power = this.samples.reduce((sum, sample) => sum + sample * sample, 0) / this.samples.length;
    return Math.min(1, Math.sqrt(power) * 5);
  }

  /** Resolves when speech ends or is stopped. Never rejects: captions are always on screen. */
  speak(text: string, fetchPiece: FetchPiece): Promise<void> {
    this.stop();
    // Stopping must not wait for a piece that is still being fetched.
    const stopped = new Promise<void>((resolve) => {
      this.giveUp = resolve;
    });
    return Promise.race([this.sayAll(text, fetchPiece), stopped]);
  }

  private async sayAll(text: string, fetchPiece: FetchPiece): Promise<void> {
    const job = this.job;
    let next = fetchPiece(0).catch(() => undefined);
    for (let index = 0; ; index += 1) {
      const piece = await next;
      if (job !== this.job || piece === null) {
        return;
      }
      let buffer: AudioBuffer | undefined;
      try {
        buffer = piece && (await this.context.decodeAudioData(await piece.arrayBuffer()));
      } catch {
        buffer = undefined;
      }
      if (job !== this.job) {
        return;
      }
      if (!buffer) {
        if (index === 0) {
          await this.browserVoice(text);
        }
        return;
      }
      next = fetchPiece(index + 1).catch(() => undefined);
      await this.play(buffer);
      if (job !== this.job) {
        return;
      }
    }
  }

  stop(): void {
    this.job += 1;
    this.stopCurrent?.();
    this.stopCurrent = null;
    this.giveUp?.();
    this.giveUp = null;
  }

  private play(buffer: AudioBuffer): Promise<void> {
    return new Promise((resolve) => {
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.meter);
      const done = () => {
        source.onended = null;
        source.disconnect();
        resolve();
      };
      source.onended = done;
      this.stopCurrent = () => {
        source.stop();
        done();
      };
      source.start();
    });
  }

  private browserVoice(text: string): Promise<void> {
    if (!('speechSynthesis' in window)) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text.split('\n\n')[0]);
      utterance.lang = 'en';
      utterance.rate = 0.95;
      // Some browsers never report the end, so do not wait forever.
      const timer = window.setTimeout(() => done(), 4000 + text.length * 90);
      const done = () => {
        window.clearTimeout(timer);
        utterance.onend = null;
        utterance.onerror = null;
        this.browserTalking = false;
        resolve();
      };
      utterance.onend = done;
      utterance.onerror = done;
      this.stopCurrent = () => {
        window.speechSynthesis.cancel();
        done();
      };
      this.browserTalking = true;
      window.speechSynthesis.speak(utterance);
    });
  }
}
