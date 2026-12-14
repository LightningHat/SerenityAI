import { useEffect, useRef } from 'react';

interface VoiceWaveformProps {
  active: boolean;
  stream: MediaStream | null;
}

export function VoiceWaveform({ active, stream }: VoiceWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active || !stream || !canvasRef.current) {
      return;
    }

    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }

    const audioContext = new AudioContext();
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 64;
    const source = audioContext.createMediaStreamSource(stream);
    source.connect(analyser);
    const values = new Uint8Array(analyser.frequencyBinCount);

    const draw = () => {
      frameRef.current = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(values);
      context.clearRect(0, 0, canvas.width, canvas.height);
      const barWidth = canvas.width / values.length;
      values.forEach((value, index) => {
        const height = Math.max(2, (value / 255) * canvas.height);
        context.fillStyle = '#3f6f5a';
        context.fillRect(index * barWidth, (canvas.height - height) / 2, Math.max(1, barWidth - 2), height);
      });
    };

    draw();

    return () => {
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
      }
      source.disconnect();
      void audioContext.close();
    };
  }, [active, stream]);

  if (!active) {
    return null;
  }

  return <canvas ref={canvasRef} width={120} height={28} className="voice-wave" aria-hidden="true" />;
}
