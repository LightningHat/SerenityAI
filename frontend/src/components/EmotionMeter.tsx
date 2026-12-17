interface EmotionMeterProps {
  title: string;
  scores: Record<string, number> | null;
  /** Shown instead of a result while there is nothing to show. */
  waiting: string;
  /** Scores from which an emotion is named, and named with "maybe". */
  sure: number;
  maybe: number;
  live?: boolean;
}

const ORDER = ['happy', 'neutral', 'sad', 'fearful', 'angry'];

export function describeEmotion(scores: Record<string, number>, sure: number, maybe: number): string {
  const [emotion, score] = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return score >= sure ? emotion : score >= maybe ? `maybe ${emotion}` : 'a mix';
}

/** Five moving bars, so the estimate and its doubts are both on screen. */
export function EmotionMeter({ title, scores, waiting, sure, maybe, live }: EmotionMeterProps) {
  const top = scores && Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0];
  return (
    <div className="meter" data-emotion={top ?? undefined}>
      <div className="meter-head">
        <span className="meter-title">
          {live && <span className={`meter-dot ${scores ? 'meter-dot-on' : ''}`} aria-hidden="true" />}
          {title}
        </span>
        <span className="meter-word">{scores ? describeEmotion(scores, sure, maybe) : waiting}</span>
      </div>
      <ul className="meter-bars">
        {ORDER.map((emotion) => {
          const share = Math.round((scores?.[emotion] ?? 0) * 100);
          return (
            <li key={emotion} className={emotion === top ? 'meter-top' : ''}>
              <span>{emotion}</span>
              <span className="meter-track">
                <span className={`meter-fill meter-${emotion}`} style={{ transform: `scaleX(${share / 100})` }} />
              </span>
              <span className="meter-share">{scores ? `${share}%` : '–'}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
