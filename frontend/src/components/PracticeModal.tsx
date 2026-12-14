import { Leaf, X } from 'lucide-react';

export interface PracticeContent {
  title: string;
  description: string;
  steps: string[];
}

interface PracticeModalProps {
  practice: PracticeContent | null;
  onClose: () => void;
}

export function PracticeModal({ practice, onClose }: PracticeModalProps) {
  if (!practice) {
    return null;
  }

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="practice-title">
      <div className="modal">
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
        <div className="modal-icon">
          <Leaf size={22} strokeWidth={1.7} />
        </div>
        <h2 id="practice-title" className="modal-title">
          {practice.title}
        </h2>
        <p className="modal-copy">{practice.description}</p>
        <ol className="practice-steps">
          {practice.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div className="modal-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
