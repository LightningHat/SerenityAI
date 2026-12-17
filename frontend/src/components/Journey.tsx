import { Check } from 'lucide-react';

const STOPS = [
  { id: 'share', label: 'Catch up' },
  { id: 'reflect', label: 'Look back' },
  { id: 'support', label: 'What helps' },
  { id: 'breathe', label: 'Breathe' },
  { id: 'picture', label: 'Picture' },
  { id: 'report', label: 'Your report' },
] as const;

export type Stop = (typeof STOPS)[number]['id'];

export const STOP_TITLES: Partial<Record<Stop, string>> = {
  share: 'Let’s catch up',
  reflect: 'Looking back together',
  support: 'What holds you up',
};

/** Which part of the check-in a question belongs to. */
export function stopFor(step: string): Stop {
  return step.startsWith('open') ? 'share' : step.startsWith('support') ? 'support' : 'reflect';
}

/** Where the user is in the check-in, as a path rather than a question count. */
export function Journey({ current }: { current: Stop }) {
  const at = STOPS.findIndex((stop) => stop.id === current);
  return (
    <ol className="journey" aria-label="Your check-in">
      {STOPS.map((stop, index) => (
        <li
          key={stop.id}
          className={index < at ? 'journey-done' : index === at ? 'journey-now' : ''}
          aria-current={index === at ? 'step' : undefined}
        >
          <span className="journey-dot">{index < at && <Check size={10} strokeWidth={3} />}</span>
          <span className="journey-label">{stop.label}</span>
        </li>
      ))}
    </ol>
  );
}
