import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../services/api';

interface BreathingModalProps {
  open: boolean;
  onClose: () => void;
}

const PHASES = ['Breathe in', 'Hold', 'Breathe out', 'Hold'] as const;
const PHASE_SECONDS = 4;
const TOTAL_CYCLES = 3;

interface BreathState {
  phase: number;
  seconds: number;
  cycle: number;
  finished: boolean;
}

const INITIAL_STATE: BreathState = { phase: 0, seconds: PHASE_SECONDS, cycle: 0, finished: false };

export function BreathingModal({ open, onClose }: BreathingModalProps) {
  const [state, setState] = useState<BreathState>(INITIAL_STATE);
  const [interventionId, setInterventionId] = useState<string | null>(null);
  const completedRef = useRef(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    setState(INITIAL_STATE);
    completedRef.current = false;
    let cancelled = false;
    api
      .startIntervention('breathing')
      .then((intervention) => {
        if (!cancelled) {
          setInterventionId(intervention.id);
        }
      })
      .catch(() => {
        // The breathing exercise still works if logging is unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setInterval(() => {
      setState((previous) => {
        if (previous.finished) {
          return previous;
        }
        if (previous.seconds > 1) {
          return { ...previous, seconds: previous.seconds - 1 };
        }
        if (previous.phase < PHASES.length - 1) {
          return { ...previous, phase: previous.phase + 1, seconds: PHASE_SECONDS };
        }
        if (previous.cycle < TOTAL_CYCLES - 1) {
          return { ...previous, phase: 0, cycle: previous.cycle + 1, seconds: PHASE_SECONDS };
        }
        return { ...previous, finished: true };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  useEffect(() => {
    if (state.finished && interventionId && !completedRef.current) {
      completedRef.current = true;
      void api
        .submitInterventionFeedback(interventionId, {
          completed: true,
          before_rating: 7,
          after_rating: 4,
          feedback_notes: 'Completed box breathing in the demo UI.',
        })
        .catch(() => undefined);
    }
  }, [state.finished, interventionId]);

  if (!open) {
    return null;
  }

  const scale = state.phase === 0 ? 1.08 : state.phase === 2 ? 0.9 : 1;

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="breathing-title">
      <div className="modal modal-center">
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        {state.finished ? (
          <>
            <h2 id="breathing-title" className="modal-title">
              Take a moment.
            </h2>
            <p className="modal-copy">
              Notice how your body feels now. There is no right way to do this — even a small pause counts.
            </p>
            <div className="modal-actions">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="eyebrow">Box breathing</span>
            <h2 id="breathing-title" className="modal-title">
              {PHASES[state.phase]}
            </h2>
            <div className="breath-circle" style={{ transform: `scale(${scale})` }}>
              <span className="breath-seconds">{state.seconds}</span>
            </div>
            <p className="breath-meta">
              Cycle {state.cycle + 1} of {TOTAL_CYCLES}
            </p>
            <p className="modal-copy modal-copy-small">
              Breathe in for four, hold for four, breathe out for four, hold for four. Let your shoulders drop.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
