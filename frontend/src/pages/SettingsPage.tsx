import { useState } from 'react';
import { Shield, UserRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';

interface SettingsPageProps {
  onChangeMode: () => void;
  onCalibrate: () => void;
}

const MODE_LABELS: Record<string, string> = { text: 'Text only', voice: 'Voice only', video: 'Video + voice' };

export function SettingsPage({ onChangeMode, onCalibrate }: SettingsPageProps) {
  const { user, updatePreferences, logout } = useAuth();
  const preferences = user?.preferences;
  const [notifications, setNotifications] = useState(preferences?.notifications_enabled ?? true);
  const [quietStart, setQuietStart] = useState(preferences?.quiet_start ?? '22:00');
  const [quietEnd, setQuietEnd] = useState(preferences?.quiet_end ?? '07:00');
  const [voiceAnalysis, setVoiceAnalysis] = useState(preferences?.voice_analysis_enabled ?? true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  if (!user) {
    return null;
  }

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await updatePreferences({
        notifications_enabled: notifications,
        quiet_start: quietStart,
        quiet_end: quietEnd,
        voice_analysis_enabled: voiceAnalysis,
      });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your preferences.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (confirmText !== 'DELETE') {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteAllData();
      logout();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete your data.');
      setDeleting(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Your space, your rules</span>
          <h1 className="page-title">Settings</h1>
        </div>
      </header>

      <div className="settings-grid">
        <section className="card settings-section">
          <div className="settings-section-head">
            <span className="settings-icon">
              <UserRound size={18} strokeWidth={1.7} />
            </span>
            <div>
              <h2 className="card-title">Profile</h2>
              <p className="card-caption">How Serenity knows you.</p>
            </div>
          </div>
          <dl className="profile-list">
            <div>
              <dt>Name</dt>
              <dd>{user.name}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{user.email}</dd>
            </div>
            <div>
              <dt>Timezone</dt>
              <dd>{user.timezone}</dd>
            </div>
          </dl>
        </section>

        <section className="card settings-section">
          <h2 className="card-title">Preferences</h2>

          <div className="settings-row">
            <div className="settings-row-main">
              <span className="settings-row-title">Follow-up notifications</span>
              <span className="settings-row-copy">
                Gentle check-ins after events you mention, kept inside your quiet hours.
              </span>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={notifications}
                onChange={(event) => setNotifications(event.target.checked)}
                aria-label="Enable follow-up notifications"
              />
              <span className="switch-track" />
            </label>
          </div>

          <div className="settings-row">
            <div className="settings-row-main">
              <span className="settings-row-title">Quiet hours</span>
              <span className="settings-row-copy">No check-ins will be scheduled during this window.</span>
            </div>
            <div className="time-row">
              <label className="time-field">
                <span>From</span>
                <input
                  className="input input-time"
                  type="time"
                  value={quietStart}
                  onChange={(event) => setQuietStart(event.target.value)}
                />
              </label>
              <label className="time-field">
                <span>To</span>
                <input
                  className="input input-time"
                  type="time"
                  value={quietEnd}
                  onChange={(event) => setQuietEnd(event.target.value)}
                />
              </label>
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-main">
              <span className="settings-row-title">
                How you talk: {MODE_LABELS[preferences?.preferred_mode ?? ''] ?? 'Not chosen'}
              </span>
              <span className="settings-row-copy">Text only, voice only, or video with voice.</span>
            </div>
            <div className="session-head-actions">
              {(preferences?.preferred_mode === 'voice' || preferences?.preferred_mode === 'video') && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={onCalibrate}>
                  {preferences.preferred_mode === 'video' ? 'Relearn my voice and face' : 'Relearn my voice'}
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={onChangeMode}>
                Change
              </button>
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-main">
              <span className="settings-row-title">Emotion estimates</span>
              <span className="settings-row-copy">
                From your voice, and your face in video sessions. Turning this off switches you to text only and deletes
                your voice and face measurements.
              </span>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={voiceAnalysis}
                onChange={(event) => setVoiceAnalysis(event.target.checked)}
                aria-label="Enable emotion estimates"
              />
              <span className="switch-track" />
            </label>
          </div>

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          <div className="save-row">
            <button type="button" className="btn btn-primary" onClick={() => void handleSave()} disabled={saving}>
              {saving ? 'Saving…' : 'Save preferences'}
            </button>
            {saved && <span className="saved-note">Saved</span>}
          </div>
        </section>

        <section className="card settings-section">
          <div className="settings-section-head">
            <span className="settings-icon">
              <Shield size={18} strokeWidth={1.7} />
            </span>
            <div>
              <h2 className="card-title">Privacy and data</h2>
              <p className="card-caption">You stay in control of what is stored.</p>
            </div>
          </div>
          <p className="settings-copy">
            Serenity stores your conversations, check-in reports, extracted memories, emotional estimates, and
            grounding history so it can support you over time. Voice recordings are removed after transcription, and a picture is kept only if you add one to a report. Deleting your
            account removes everything permanently.
          </p>
          <div className="danger-zone">
            <div>
              <span className="danger-title">Delete account and all data</span>
              <span className="settings-row-copy">This cannot be undone.</span>
            </div>
            <button type="button" className="btn btn-danger" onClick={() => setDeleteOpen(true)}>
              Delete everything
            </button>
          </div>
        </section>

        <p className="page-footnote">
          Serenity is a wellness companion. It does not diagnose conditions, provide therapy, or replace
          professional care. If you are in danger, contact local emergency services or a crisis helpline.
        </p>
      </div>

      {deleteOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="delete-title">
          <div className="modal">
            <h2 id="delete-title" className="modal-title">
              Delete everything?
            </h2>
            <p className="modal-copy">
              This permanently removes your account, conversations, memories, and insights. There is no
              recovery. Type <strong>DELETE</strong> to confirm.
            </p>
            <input
              className="input"
              type="text"
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              placeholder="DELETE"
              aria-label="Type DELETE to confirm"
            />
            {deleteError && (
              <p className="form-error" role="alert">
                {deleteError}
              </p>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setDeleteOpen(false);
                  setConfirmText('');
                  setDeleteError(null);
                }}
                disabled={deleting}
              >
                Keep my account
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleDelete()}
                disabled={deleting || confirmText !== 'DELETE'}
              >
                {deleting ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
