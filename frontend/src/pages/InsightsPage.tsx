import { useEffect, useState } from 'react';
import { Activity, Eye, Footprints, PenLine, RefreshCw, Wind } from 'lucide-react';
import { BreathingModal } from '../components/BreathingModal';
import { PracticeModal, type PracticeContent } from '../components/PracticeModal';
import { api } from '../services/api';
import type { WellbeingSummary } from '../types';

function titleCase(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function shortDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

const PRACTICES: Array<{
  type: string;
  title: string;
  copy: string;
  icon: typeof Wind;
  steps: string[];
}> = [
  {
    type: 'breathing',
    title: 'Box breathing',
    copy: 'A slow four-part breath to settle your body.',
    icon: Wind,
    steps: [],
  },
  {
    type: 'break',
    title: 'Sensory reset',
    copy: 'Step away from screens and notice the room.',
    icon: Eye,
    steps: [
      'Put your phone or laptop aside for five minutes.',
      'Name three things you can see around you.',
      'Name two sounds you can hear right now.',
      'Name one thing you can physically touch.',
    ],
  },
  {
    type: 'walk',
    title: 'Gentle walk',
    copy: 'Ten minutes outside to change the scene.',
    icon: Footprints,
    steps: [
      'Leave the room you are in.',
      'Walk at an easy pace for ten minutes.',
      'Let your eyes rest on something far away.',
      'Notice one thing that feels pleasant on the way.',
    ],
  },
  {
    type: 'journaling',
    title: 'Thought dump',
    copy: 'Three unfiltered minutes of writing.',
    icon: PenLine,
    steps: [
      'Open a blank note or pick up a pen.',
      'Write whatever is on your mind for three minutes.',
      'Do not edit, organise, or judge it.',
      'Close the note when the timer ends.',
    ],
  },
];

export function InsightsPage() {
  const [summary, setSummary] = useState<WellbeingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [breathingOpen, setBreathingOpen] = useState(false);
  const [practice, setPractice] = useState<PracticeContent | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .getWeeklyInsights()
      .then(setSummary)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) {
    return (
      <div className="page">
        <header className="page-head">
          <div>
            <span className="eyebrow">Seven-day view</span>
            <h1 className="page-title">Insights</h1>
          </div>
        </header>
        <p className="chat-status">Gathering your week…</p>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="page">
        <header className="page-head">
          <div>
            <span className="eyebrow">Seven-day view</span>
            <h1 className="page-title">Insights</h1>
          </div>
        </header>
        <div className="empty-state">
          <Activity size={22} strokeWidth={1.6} />
          <h2>Insights are unavailable right now.</h2>
          <p>{error ?? 'Please try again in a moment.'}</p>
          <button type="button" className="btn btn-ghost" onClick={load}>
            <RefreshCw size={15} /> Try again
          </button>
        </div>
      </div>
    );
  }

  const emotionEntries = Object.entries(summary.most_frequent_emotions).sort((a, b) => b[1] - a[1]);
  const topEmotion = emotionEntries[0]?.[0] ?? '—';
  const maxEmotionCount = emotionEntries[0]?.[1] ?? 0;
  const hasData = summary.weekly_trends.some((day) => day.conversations_count > 0);

  const chartWidth = 640;
  const chartHeight = 190;
  const padX = 44;
  const stepX = (chartWidth - padX * 2) / 6;
  const pointFor = (index: number, stress: number) => {
    const x = padX + index * stepX;
    const y = 26 + (1 - (Math.min(Math.max(stress, 1), 10) - 1) / 9) * 118;
    return { x, y };
  };
  const points = summary.weekly_trends
    .map((day, index) => ({ day, index }))
    .filter(({ day }) => day.conversations_count > 0 && day.stress_level != null)
    .map(({ day, index }) => pointFor(index, day.stress_level as number));
  const linePath = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');

  const handlePractice = (type: string) => {
    if (type === 'breathing') {
      setBreathingOpen(true);
      return;
    }
    const match = PRACTICES.find((item) => item.type === type);
    if (match) {
      setPractice({ title: match.title, description: match.copy, steps: match.steps });
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Seven-day view</span>
          <h1 className="page-title">Insights</h1>
        </div>
        <button type="button" className="btn btn-ghost" onClick={load}>
          <RefreshCw size={15} strokeWidth={1.8} />
          <span>Refresh</span>
        </button>
      </header>

      <div className="kpi-grid">
        <div className="card kpi">
          <span className="kpi-label">Check-ins</span>
          <span className="kpi-value">{summary.total_conversations}</span>
          <span className="kpi-caption">with emotional signal this week</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Average stress</span>
          <span className="kpi-value">
            {summary.average_stress != null ? summary.average_stress.toFixed(1) : '—'}
            {summary.average_stress != null && <span className="kpi-unit">/10</span>}
          </span>
          <span className="kpi-caption">acoustic estimate, not a diagnosis</span>
        </div>
        <div className="card kpi">
          <span className="kpi-label">Most frequent</span>
          <span className="kpi-value kpi-value-word">{titleCase(topEmotion)}</span>
          <span className="kpi-caption">prevailing tone in your check-ins</span>
        </div>
      </div>

      <p className="summary-line">{summary.summary_text}</p>

      <section className="card chart-card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Stress rhythm</h2>
            <p className="card-caption">Only days with a conversation are plotted.</p>
          </div>
          <span className="chart-legend">
            <span className="chart-legend-dot" /> lower is calmer
          </span>
        </div>

        {hasData && points.length > 0 ? (
          <svg
            className="trend-chart"
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            role="img"
            aria-label="Stress level across the last seven days"
          >
            {[1, 4, 7, 10].map((level) => {
              const { y } = pointFor(0, level);
              return (
                <g key={level}>
                  <line x1={padX} x2={chartWidth - padX} y1={y} y2={y} className="chart-grid" />
                  <text x={padX - 12} y={y + 4} className="chart-axis" textAnchor="end">
                    {level}
                  </text>
                </g>
              );
            })}
            {linePath && <path d={linePath} className="chart-line" />}
            {points.map((point, index) => (
              <circle key={index} cx={point.x} cy={point.y} r={4.5} className="chart-dot" />
            ))}
            {summary.weekly_trends.map((day, index) => {
              const active = day.conversations_count > 0;
              return (
                <text
                  key={day.date}
                  x={padX + index * stepX}
                  y={chartHeight - 18}
                  textAnchor="middle"
                  className={`chart-day ${active ? 'chart-day-active' : ''}`}
                >
                  {day.day}
                </text>
              );
            })}
          </svg>
        ) : (
          <div className="chart-empty">
            <p>No check-ins in the last seven days. Start a conversation to see your rhythm here.</p>
          </div>
        )}
      </section>

      <div className="two-col">
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Emotional range</h2>
              <p className="card-caption">How often each tone appeared.</p>
            </div>
          </div>
          {emotionEntries.length > 0 ? (
            <ul className="emotion-bars">
              {emotionEntries.slice(0, 5).map(([emotion, count]) => (
                <li key={emotion}>
                  <span className="emotion-bar-label">{titleCase(emotion)}</span>
                  <span className="emotion-bar-track">
                    <span
                      className="emotion-bar-fill"
                      style={{ width: `${maxEmotionCount ? Math.max(8, (count / maxEmotionCount) * 100) : 0}%` }}
                    />
                  </span>
                  <span className="emotion-bar-count">{count}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty-copy">Emotional tone will appear after your first voice check-in.</p>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Recent practices</h2>
              <p className="card-caption">Grounding moments you have tried.</p>
            </div>
          </div>
          {summary.recent_interventions.length > 0 ? (
            <ul className="practice-history">
              {summary.recent_interventions.map((item) => (
                <li key={item.id}>
                  <div>
                    <span className="practice-history-title">{item.title}</span>
                    <span className="practice-history-date">{shortDate(item.recommended_at)}</span>
                  </div>
                  <span className={`status-pill ${item.completed_at ? 'done' : ''}`}>
                    {item.completed_at ? 'Completed' : 'Started'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty-copy">Nothing yet. Try a practice below whenever you need a pause.</p>
          )}
        </section>
      </div>

      <section>
        <div className="section-head">
          <h2 className="card-title">Grounding practices</h2>
          <p className="card-caption">Small, concrete things that can help in the moment.</p>
        </div>
        <div className="practice-grid">
          {PRACTICES.map(({ type, title, copy, icon: Icon }) => (
            <button key={type} type="button" className="card practice-card" onClick={() => handlePractice(type)}>
              <span className="practice-icon">
                <Icon size={19} strokeWidth={1.7} />
              </span>
              <span className="practice-title">{title}</span>
              <span className="practice-copy">{copy}</span>
              <span className="practice-action">{type === 'breathing' ? 'Begin 3 cycles' : 'View steps'}</span>
            </button>
          ))}
        </div>
      </section>

      <p className="page-footnote">
        These signals come from short voice samples and conversation text. They are wellness estimates, not
        clinical measurements.
      </p>

      <BreathingModal open={breathingOpen} onClose={() => setBreathingOpen(false)} />
      <PracticeModal practice={practice} onClose={() => setPractice(null)} />
    </div>
  );
}
