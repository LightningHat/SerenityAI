import { useEffect, useState } from 'react';
import { Mail, Phone, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import type { CheckInReportData, Doctor } from '../types';

const BANDS: Record<CheckInReportData['band'], string> = {
  minimal: 'Few signs of difficulty',
  mild: 'Some signs of difficulty',
  moderate: 'Noticeable difficulty',
  severe: 'A lot of difficulty',
};

const STEP_LABELS: Record<string, string> = {
  open: 'How you’ve been',
  open_follow_up: 'Follow-up',
  nervous: 'Feeling nervous',
  worry: 'Worrying',
  low: 'Feeling down',
  interest: 'Losing interest',
  support: 'What helps',
  support_follow_up: 'Follow-up',
};

/** Counts up to `value` when asked to, for the first time a report is shown. */
function useCountUp(value: number, animate: boolean): number {
  const [shown, setShown] = useState(animate ? 0 : value);
  useEffect(() => {
    if (!animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      return;
    }
    const began = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, now - began - 500) / 900);
      setShown(Math.round(value * progress));
      if (progress < 1) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, animate]);
  return shown;
}

/** The picture from the end of the check-in, which the user can remove. */
function ReportPhoto({ checkInId }: { checkInId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'showing' | 'confirming' | 'removed'>('showing');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let made: string | null = null;
    let current = true;
    api
      .getCheckInPhoto(checkInId)
      .then((photo) => {
        if (current) {
          made = URL.createObjectURL(photo);
          setUrl(made);
        }
      })
      .catch(() => current && setError('Your picture could not be loaded.'));
    return () => {
      current = false;
      if (made) {
        URL.revokeObjectURL(made);
      }
    };
  }, [checkInId]);

  const remove = async () => {
    try {
      await api.deleteCheckInPhoto(checkInId);
      setState('removed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your picture could not be removed.');
    }
  };

  if (state === 'removed') {
    return null;
  }
  return (
    <figure className="report-photo">
      {url && (
        <div className="polaroid polaroid-small">
          <div className="polaroid-window">
            <img src={url} alt="You, at the end of this check-in" className="polaroid-image polaroid-developing" />
          </div>
        </div>
      )}
      {error && <p className="empty-copy">{error}</p>}
      <figcaption>
        {state === 'confirming' ? (
          <>
            Remove for good?{' '}
            <button type="button" className="link-btn" onClick={() => void remove()}>
              Remove
            </button>{' '}
            <button type="button" className="link-btn" onClick={() => setState('showing')}>
              Keep
            </button>
          </>
        ) : (
          url && (
            <button type="button" className="link-btn" onClick={() => setState('confirming')}>
              <Trash2 size={11} /> Remove picture
            </button>
          )
        )}
      </figcaption>
    </figure>
  );
}

function Score({ label, value, max, animate }: { label: string; value: number; max: number; animate: boolean }) {
  const shown = useCountUp(value, animate);
  return (
    <div className="score-row">
      <span>{label}</span>
      <span className="emotion-bar-track">
        <span className="emotion-bar-fill" style={{ width: `${(shown / max) * 100}%` }} />
      </span>
      <span className="score-value">
        {shown} of {max}
      </span>
    </div>
  );
}

interface CheckInReportProps {
  report: CheckInReportData;
  checkInId: string;
  hasPhoto: boolean;
  /** Reveals the report step by step, the first time it is shown. */
  celebrate?: boolean;
}

export function CheckInReport({ report, checkInId, hasPhoto, celebrate = false }: CheckInReportProps) {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [doctorError, setDoctorError] = useState(false);

  useEffect(() => {
    let current = true;
    setDoctorError(false);
    api
      .getDoctors(report.focus)
      .then((items) => current && setDoctors(items))
      .catch(() => current && setDoctorError(true));
    return () => {
      current = false;
    };
  }, [report]);

  return (
    <div className={`report ${celebrate ? 'report-reveal' : ''}`}>
      <section className="card report-hero">
        <div>
          <span className="eyebrow">Your check-in</span>
          <h2 className="report-band">{BANDS[report.band]}</h2>
          <p className="report-summary">{report.summary}</p>
          <Score label="Anxiety and worry" value={report.anxiety_score} max={6} animate={celebrate} />
          <Score label="Low mood" value={report.low_mood_score} max={6} animate={celebrate} />
          <p className="card-caption">
            Based only on your answers to the PHQ-4, a short screening questionnaire. This is not a diagnosis.
          </p>
        </div>
        {hasPhoto && <ReportPhoto checkInId={checkInId} />}
      </section>

      <section className="card">
        <h3 className="card-title">What you could try next</h3>
        <ul className="report-steps">
          {report.next_steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ul>
      </section>

      {report.emotions.length > 0 && (
        <section className="card">
          <h3 className="card-title">How you came across</h3>
          <p className="card-caption">Automatic estimates from your voice, and your face in video sessions. They can be wrong and don’t affect the scores above.</p>
          <ol className="emotion-timeline">
            {report.emotions.map((point, index) => (
              <li key={`${point.step}-${index}`}>
                <span>{STEP_LABELS[point.step] ?? point.step}</span>
                <span className={`emotion-pill ${point.emotion === 'unclear' ? 'emotion-pill-unclear' : ''}`}>
                  {point.emotion === 'unclear' && point.leaning ? `maybe ${point.leaning}` : point.emotion}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="card">
        <h3 className="card-title">People you could talk to later</h3>
        <p className="demo-notice">
          These are invented profiles for demonstration. They are not real doctors, and the contact details do not
          work. For real support in India, call Tele-MANAS on <a href="tel:14416">14416</a>.
        </p>
        {doctorError && <p className="empty-copy">The list could not be loaded. Reopen this report to try again.</p>}
        <div className="doctor-grid">
          {doctors.map((doctor) => (
            <article key={doctor.id} className="doctor-card">
              <span className="demo-badge">Demo profile</span>
              <h4 className="doctor-name">{doctor.name}</h4>
              <p className="doctor-title">
                {doctor.title} · {doctor.languages.join(', ')}
              </p>
              <p className="doctor-copy">{doctor.approach}</p>
              <p className="doctor-contact">
                <Mail size={13} strokeWidth={1.8} aria-label="Email" /> {doctor.email}
              </p>
              <p className="doctor-contact">
                <Phone size={13} strokeWidth={1.8} aria-label="Phone" /> {doctor.phone}
              </p>
            </article>
          ))}
        </div>
      </section>

      <details className="card report-answers">
        <summary className="card-title">Your answers</summary>
        <dl>
          {report.answers.map((item, index) => (
            <div key={`${index}-${item.question}`}>
              <dt>{item.question}</dt>
              <dd>{item.answer}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}
