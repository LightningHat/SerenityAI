/** A camera click, made from two short bursts of noise so no sound file is needed. */
export function playShutter(): void {
  try {
    const context = new AudioContext();
    const click = (at: number, length: number, pitch: number, loudness: number) => {
      const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * length), context.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) {
        samples[i] = (Math.random() * 2 - 1) * Math.exp((-6 * i) / samples.length);
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = pitch;
      filter.Q.value = 0.8;
      const gain = context.createGain();
      gain.gain.value = loudness;
      source.connect(filter).connect(gain).connect(context.destination);
      source.start(context.currentTime + at);
    };
    click(0, 0.035, 3200, 0.9);
    click(0.085, 0.06, 1900, 0.7);
    window.setTimeout(() => void context.close(), 500);
  } catch {
    // The picture matters more than the sound.
  }
}
