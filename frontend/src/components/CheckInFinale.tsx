import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { Companion } from './Companion';
import { Journey } from './Journey';
import { PhotoMoment } from './PhotoMoment';

interface CheckInFinaleProps {
  checkInId: string;
  stream: MediaStream | null;
  onDone: () => void;
}

const HALF_BREATH_MS = 4000;
const HALF_BREATHS = 6;

/** What happens between the last answer and the report: three breaths and an optional picture. */
export function CheckInFinale({ checkInId, stream, onDone }: CheckInFinaleProps) {
  const [step, setStep] = useState<'breathe' | 'picture'>('breathe');
  const [half, setHalf] = useState(0);

  useEffect(() => {
    if (step !== 'breathe') {
      return;
    }
    const timer = window.setTimeout(() => (half + 1 < HALF_BREATHS ? setHalf(half + 1) : setStep('picture')), HALF_BREATH_MS);
    return () => window.clearTimeout(timer);
  }, [step, half]);

  const breathingIn = half % 2 === 0;

  return (
    <div className="finale" role="dialog" aria-modal="true" aria-label="Finishing your check-in">
      <Journey current={step === 'breathe' ? 'breathe' : 'picture'} />
      {step === 'breathe' ? (
        <div className="finale-step">
          <div className={`breath-scene ${breathingIn ? 'breath-in' : 'breath-out'}`}>
            <span className="breath-halo" />
            <Companion state="breathing" />
          </div>
          <h2 key={half} className="finale-title finale-swap" aria-live="polite">
            {breathingIn ? 'Breathe in…' : 'And slowly out…'}
          </h2>
          <p className="finale-copy">Breath {Math.floor(half / 2) + 1} of 3. Let your shoulders drop.</p>
          <div className="finale-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setStep('picture')}>
              Skip
            </button>
          </div>
        </div>
      ) : (
        <PhotoMoment
          stream={stream}
          onKeep={async (photo) => {
            await api.saveCheckInPhoto(checkInId, photo);
            onDone();
          }}
          onSkip={onDone}
        />
      )}
    </div>
  );
}
