import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckInFinale } from '../components/CheckInFinale';
import { CheckInReport } from '../components/CheckInReport';
import { Companion } from '../components/Companion';
import { CrisisModal } from '../components/CrisisModal';
import { Journey, STOP_TITLES, stopFor } from '../components/Journey';
import { api, type CheckInAnswer } from '../services/api';
import type { CheckIn } from '../types';

export function TextCheckIn({ onDone }: { onDone: () => void }) {
  const [checkIn, setCheckIn] = useState<CheckIn | null>(null);
  const [finaleSeen, setFinaleSeen] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);

  const start = () => {
    setError(null);
    api
      .startCheckIn('text')
      .then(setCheckIn)
      .catch((err: Error) => setError(err.message));
  };

  useEffect(() => {
    // Strict mode runs effects twice in development; one check-in is enough.
    if (!startedRef.current) {
      startedRef.current = true;
      start();
    }
  }, []);

  const answer = async (value: CheckInAnswer) => {
    if (!checkIn || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setCheckIn(await api.answerCheckIn(checkIn, value));
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save that answer.');
    } finally {
      setBusy(false);
    }
  };

  const skip = () => {
    if (checkIn) {
      void api.skipCheckIn(checkIn.id).catch(() => undefined);
    }
    onDone();
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim()) {
      void answer({ text: draft.trim() });
    }
  };

  const showReport = async (finished: CheckIn) => {
    // Asks again because the picture was added after this report was made.
    setCheckIn(await api.getCheckIn(finished.id).catch(() => finished));
    setFinaleSeen(true);
  };

  if (checkIn?.status === 'completed' && !finaleSeen) {
    return <CheckInFinale checkInId={checkIn.id} stream={null} onDone={() => void showReport(checkIn)} />;
  }

  if (checkIn?.status === 'completed' && checkIn.report) {
    return (
      <div className="page">
        <header className="page-head">
          <h1 className="page-title">Your report</h1>
          <button type="button" className="btn btn-primary" onClick={onDone}>
            Continue to chat
          </button>
        </header>
        <CheckInReport report={checkIn.report} checkInId={checkIn.id} hasPhoto={checkIn.has_photo} celebrate />
      </div>
    );
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Your check-in</span>
          <h1 className="page-title">{STOP_TITLES[checkIn ? stopFor(checkIn.step) : 'share']}</h1>
        </div>
        <button type="button" className="btn btn-ghost" onClick={skip}>
          Skip for now
        </button>
      </header>

      <Journey current={checkIn ? stopFor(checkIn.step) : 'share'} />

      <div className="check-in-companion">
        <Companion state={busy ? 'thinking' : 'listening'} />
      </div>
      <section className="card check-in-card">
        <div aria-live="polite">
          <p key={checkIn?.prompt} className="check-in-prompt caption-in">
            {checkIn?.prompt ?? (error ? '' : 'Getting ready…')}
          </p>
        </div>
        {checkIn?.kind === 'scale' && (
          <div className="scale-options">
            {checkIn.options.map((option, index) => (
              <button key={option} type="button" className="suggestion" disabled={busy} onClick={() => void answer({ choice: index })}>
                {option}
              </button>
            ))}
          </div>
        )}
        {checkIn?.kind === 'open' && (
          <form onSubmit={handleSubmit}>
            <textarea
              className="input check-in-input"
              rows={4}
              maxLength={4000}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Share as much or as little as you like"
              aria-label="Your answer"
              disabled={busy}
            />
            <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim()}>
              {busy ? 'One moment…' : 'Next'}
            </button>
          </form>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {error && !checkIn && (
          <button type="button" className="btn btn-primary" onClick={start}>
            Try again
          </button>
        )}
      </section>
      <p className="page-footnote">
        This is a short screening, not a diagnosis. It usually takes a couple of minutes.
      </p>
      <CrisisModal open={checkIn?.status === 'stopped_crisis'} onClose={onDone} />
    </div>
  );
}
