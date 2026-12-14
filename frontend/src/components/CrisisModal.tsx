import { HeartHandshake, X } from 'lucide-react';

interface CrisisModalProps {
  open: boolean;
  onClose: () => void;
}

const HELPLINES = [
  { region: 'India', name: 'Tele-MANAS', number: '14416', href: 'tel:14416' },
  { region: 'India', name: 'Kiran Mental Health Helpline', number: '1800-599-0019', href: 'tel:18005990019' },
  { region: 'India', name: 'Vandrevala Foundation', number: '+91 99996 66555', href: 'tel:+919999666555' },
  { region: 'US & Canada', name: 'Suicide & Crisis Lifeline', number: '988', href: 'tel:988' },
  { region: 'UK', name: 'NHS Mental Health', number: '111', href: 'tel:111' },
];

export function CrisisModal({ open, onClose }: CrisisModalProps) {
  if (!open) {
    return null;
  }

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="crisis-title">
      <div className="modal">
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <div className="modal-icon">
          <HeartHandshake size={22} strokeWidth={1.7} />
        </div>
        <h2 id="crisis-title" className="modal-title">
          You deserve immediate support.
        </h2>
        <p className="modal-copy">
          I’m really glad you told me. I’m an AI companion, so I can’t keep you safe on my own — please reach out to
          someone trained to help right now. You don’t have to carry this alone.
        </p>

        <div className="helpline-list">
          {HELPLINES.map((line) => (
            <a key={`${line.name}-${line.number}`} className="helpline" href={line.href}>
              <div>
                <span className="helpline-region">{line.region}</span>
                <span className="helpline-name">{line.name}</span>
              </div>
              <span className="helpline-number">{line.number}</span>
            </a>
          ))}
        </div>

        <p className="modal-footnote">
          If you are in immediate danger, call your local emergency number. International resources:{' '}
          <a href="https://findahelpline.com" target="_blank" rel="noreferrer">
            findahelpline.com
          </a>
          . If you can, reach out to a person you trust and let them stay with you.
        </p>

        <div className="modal-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            I’m safe for now
          </button>
        </div>
      </div>
    </div>
  );
}
