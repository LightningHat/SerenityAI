import { useEffect, useState } from 'react';
import { ArrowLeft, ClipboardList } from 'lucide-react';
import { CheckInReport } from '../components/CheckInReport';
import { api } from '../services/api';
import type { CheckIn, CheckInListItem } from '../types';

export function ReportsPage({ onNewCheckIn }: { onNewCheckIn: () => void }) {
  const [items, setItems] = useState<CheckInListItem[] | null>(null);
  const [open, setOpen] = useState<CheckIn | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getCheckIns()
      .then((all) => setItems(all.filter((item) => item.status === 'completed')))
      .catch((err: Error) => setError(err.message));
  }, []);

  const show = (id: string) => {
    setError(null);
    api
      .getCheckIn(id)
      .then(setOpen)
      .catch((err: Error) => setError(err.message));
  };

  const formatDate = (value: string) => new Date(value).toLocaleDateString([], { dateStyle: 'long' });

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Check-ins</span>
          <h1 className="page-title">{open ? formatDate(open.created_at) : 'Reports'}</h1>
        </div>
        {open ? (
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(null)}>
            <ArrowLeft size={15} strokeWidth={1.8} /> All reports
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={onNewCheckIn}>
            New check-in
          </button>
        )}
      </header>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {open?.report ? (
        <CheckInReport report={open.report} checkInId={open.id} hasPhoto={open.has_photo} />
      ) : items === null ? (
        !error && <p className="empty-copy">Loading…</p>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <ClipboardList size={22} strokeWidth={1.6} />
          <h2>No reports yet</h2>
          <p>Finish a check-in and its report will stay here, along with the list of people you could talk to.</p>
        </div>
      ) : (
        <div className="report-list">
          {items.map((item) => (
            <button key={item.id} type="button" className="card report-item" onClick={() => show(item.id)}>
              <span className="card-title">{formatDate(item.created_at)}</span>
              <span className="card-caption">
                Score {item.score} of 12 · {item.band}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
