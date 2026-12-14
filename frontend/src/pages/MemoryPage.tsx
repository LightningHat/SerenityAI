import { useEffect, useState } from 'react';
import { BookOpen, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import type { Memory } from '../types';

const TYPE_LABELS: Record<string, string> = {
  fact: 'Fact',
  preference: 'Preference',
  goal: 'Goal',
  person: 'Person',
  milestone: 'Milestone',
};

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

export function MemoryPage() {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .getMemories()
      .then(setMemories)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    setError(null);
    try {
      await api.deleteMemory(id);
      setMemories((current) => current.filter((memory) => memory.id !== id));
      setConfirmId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete that memory.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">What Serenity carries forward</span>
          <h1 className="page-title">Memory</h1>
        </div>
        <button type="button" className="btn btn-ghost" onClick={load}>
          <RefreshCw size={15} strokeWidth={1.8} />
          <span>Refresh</span>
        </button>
      </header>

      <p className="settings-lede">
        These are details Serenity saved from your conversations — goals, people, preferences, and moments that
        mattered. You can remove any of them at any time.
      </p>

      {loading ? (
        <p className="chat-status">Loading memories…</p>
      ) : error ? (
        <div className="empty-state">
          <BookOpen size={22} strokeWidth={1.6} />
          <h2>Memory is unavailable right now.</h2>
          <p>{error}</p>
          <button type="button" className="btn btn-ghost" onClick={load}>
            Try again
          </button>
        </div>
      ) : memories.length === 0 ? (
        <div className="empty-state">
          <BookOpen size={22} strokeWidth={1.6} />
          <h2>Nothing saved yet.</h2>
          <p>
            As you talk with Serenity, meaningful details — a goal, a person, an upcoming event — will appear
            here. Memories are extracted shortly after a conversation.
          </p>
        </div>
      ) : (
        <div className="memory-list">
          {memories.map((memory) => (
            <article key={memory.id} className="card memory-card">
              <div className="memory-head">
                <span className="memory-type">{TYPE_LABELS[memory.type] ?? memory.type}</span>
                <span className="memory-date">{formatDate(memory.created_at)}</span>
              </div>
              <p className="memory-content">{memory.content}</p>
              <div className="memory-footer">
                <span className="memory-importance">
                  Importance {Math.round((memory.importance ?? 1) * 100)}%
                </span>
                {confirmId === memory.id ? (
                  <div className="memory-confirm">
                    <span className="memory-confirm-text">Remove this memory?</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => void handleDelete(memory.id)}
                      disabled={deletingId === memory.id}
                    >
                      {deletingId === memory.id ? 'Removing…' : 'Remove'}
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmId(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmId(memory.id)}>
                    <Trash2 size={14} strokeWidth={1.8} />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
