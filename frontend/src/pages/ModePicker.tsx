import { useEffect, useRef, useState } from 'react';
import { Check, Leaf, MessageSquareText, Mic, Video, type LucideIcon } from 'lucide-react';
import { MIC_CONSTRAINTS, TurnRecorder } from '../audio/TurnRecorder';
import { CAMERA_CONSTRAINTS, FaceWatcher } from '../camera/FaceWatcher';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import type { SessionMode } from '../types';

interface ModePickerProps {
  /** Go straight to voice calibration for this mode. */
  calibrateFor?: 'voice' | 'video';
  onDone: () => void;
  onCancel?: () => void;
}

const MODES: Array<{ id: SessionMode; title: string; copy: string; icon: LucideIcon }> = [
  { id: 'text', title: 'Text only', copy: 'Type, and read the replies. No microphone, camera or emotion detection.', icon: MessageSquareText },
  { id: 'voice', title: 'Voice only', copy: 'Talk out loud. Your companion answers with a voice and listens for emotion.', icon: Mic },
  { id: 'video', title: 'Video + voice', copy: 'A face-to-face session with your companion, with your expression read live.', icon: Video },
];

type Calibration = 'idle' | 'listening' | 'saving' | 'done';

export function ModePicker({ calibrateFor, onDone, onCancel }: ModePickerProps) {
  const { user, updatePreferences } = useAuth();
  const current = user?.preferences?.preferred_mode;
  const [mode, setMode] = useState<SessionMode | null>(calibrateFor ?? (current === 'hybrid' ? null : (current ?? null)));
  const [step, setStep] = useState<'choose' | 'calibrate'>(calibrateFor ? 'calibrate' : 'choose');
  const [consent, setConsent] = useState(user?.preferences?.voice_analysis_enabled ?? false);
  const [busy, setBusy] = useState(false);
  const [calibration, setCalibration] = useState<Calibration>('idle');
  const [ready, setReady] = useState(false);
  const [heard, setHeard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [faceMissed, setFaceMissed] = useState(false);
  const releaseRef = useRef<(() => void) | null>(null);

  useEffect(() => () => releaseRef.current?.(), []);

  const save = async (chosen: SessionMode): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await updatePreferences(
        chosen === 'text' ? { preferred_mode: 'text' } : { preferred_mode: chosen, voice_analysis_enabled: true },
      );
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your choice.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleContinue = async () => {
    if (!mode || !(await save(mode))) {
      return;
    }
    if (mode === 'text') {
      onDone();
      return;
    }
    try {
      const known = await api.getCalibration();
      if (known.calibrated && (mode === 'voice' || known.face_calibrated)) {
        onDone();
        return;
      }
    } catch {
      // Calibrating again is harmless.
    }
    setStep('calibrate');
  };

  const calibrate = async () => {
    setError(null);
    setReady(false);
    setHeard(false);
    setCalibration('listening');
    const context = new AudioContext();
    let stream: MediaStream | null = null;
    let recorder: TurnRecorder | null = null;
    let camera: MediaStream | null = null;
    let watcher: FaceWatcher | null = null;
    const release = () => {
      recorder?.close();
      watcher?.close();
      camera?.getTracks().forEach((track) => track.stop());
      stream?.getTracks().forEach((track) => track.stop());
      if (context.state !== 'closed') {
        void context.close();
      }
      releaseRef.current = null;
    };
    releaseRef.current = release;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
      await context.resume();
      if (mode === 'video') {
        try {
          camera = await navigator.mediaDevices.getUserMedia({ video: CAMERA_CONSTRAINTS });
          watcher = await FaceWatcher.create(camera);
        } catch (err) {
          console.warn('Calibrating without the camera:', err);
        }
      }
      recorder = await TurnRecorder.create(context, stream);
      setReady(true);
      const audio = await recorder.listen({
        silenceMs: 2200,
        onSpeechStart: () => {
          setHeard(true);
          watcher?.begin();
        },
      });
      const face = (await watcher?.end()) ?? null;
      if (!audio) {
        setCalibration('idle');
        return;
      }
      // 16 kHz, 16-bit mono is 32,000 bytes a second. The last 2.2 seconds are silence.
      if (audio.size < 32000 * 6) {
        throw new Error('That was a little short. Please read both sentences.');
      }
      setCalibration('saving');
      const saved = await api.saveCalibration({ audio, face });
      setFaceMissed(mode === 'video' && !saved.face_calibrated);
      setCalibration('done');
    } catch (err) {
      setCalibration('idle');
      setError(
        err instanceof DOMException
          ? 'Serenity could not use your microphone. Allow access in your browser, or choose text only.'
          : err instanceof Error
            ? err.message
            : 'That did not work. Please try again.',
      );
    } finally {
      release();
    }
  };

  const switchToText = async () => {
    releaseRef.current?.();
    if (await save('text')) {
      onDone();
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card picker-card">
        <div className="auth-brand">
          <span className="wordmark-mark">
            <Leaf size={18} strokeWidth={1.8} />
          </span>
          <span className="auth-brand-name">Serenity</span>
        </div>

        {step === 'choose' ? (
          <>
            <h1 className="auth-title">How would you like to talk?</h1>
            <p className="auth-subtitle">This becomes your default. You can change it at any time.</p>

            <div className="mode-list" role="radiogroup" aria-label="Conversation mode">
              {MODES.map(({ id, title, copy, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={mode === id}
                  className={`mode-option ${mode === id ? 'active' : ''}`}
                  onClick={() => {
                    setMode(id);
                    if (id === 'video' && current !== 'video') {
                      // Agreeing to voice analysis earlier did not cover the camera.
                      setConsent(false);
                    }
                  }}
                >
                  <span className="mode-icon">
                    <Icon size={19} strokeWidth={1.7} />
                  </span>
                  <span>
                    <span className="mode-title">{title}</span>
                    <span className="mode-copy">{copy}</span>
                  </span>
                </button>
              ))}
            </div>

            {mode && mode !== 'text' && (
              <div className="consent-block">
                <label className="checkbox-row">
                  <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                  <span>
                    I agree that Serenity may estimate my emotions from how my voice sounds
                    {mode === 'video' && ' and how my face looks'}. This runs on Serenity’s own server. It is only an estimate, and shows “unclear” when it isn’t sure.
                  </span>
                </label>
                <p className="consent-note">
                  Recordings are sent to Groq, an outside service, to turn speech into text, and Serenity deletes its
                  copy straight after.
                  {mode === 'video' && ' Your video stays in this browser. While your camera is on, small pictures of your face go to Serenity’s server about once a second to show your expression live. They are read in memory and never saved.'}
                </p>
              </div>
            )}

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={!mode || busy || (mode !== 'text' && !consent)}
              onClick={() => void handleContinue()}
            >
              {busy ? 'Saving…' : 'Continue'}
            </button>
            {onCancel && (
              <button type="button" className="btn btn-ghost btn-block picker-secondary" onClick={onCancel}>
                Cancel
              </button>
            )}
          </>
        ) : (
          <>
            <h1 className="auth-title">
              {mode === 'video' ? 'Let Serenity learn your voice and face' : 'Let Serenity learn your voice'}
            </h1>
            <p className="auth-subtitle">
              Everyone’s voice is different. Read this aloud in your normal, relaxed voice so changes in pitch,
              loudness and tone can be compared with how you usually sound.
              {mode === 'video' && ' Face the camera in good light while you read.'}
            </p>
            <blockquote className="calibration-text">
              The bus stops next to the library on the corner. I usually leave at half past eight and get home at
              around six.
            </blockquote>
            <p className="calibration-status" role="status">
              {calibration === 'listening' && (heard ? 'Listening… pause when you finish.' : ready ? 'Start reading when you’re ready.' : 'Getting ready…')}
              {calibration === 'saving' && 'Measuring…'}
              {calibration === 'done' && (
                <>
                  <Check size={15} strokeWidth={2} /> All set. The recording has been deleted.
                  {faceMissed && ' I couldn’t see your face clearly, so I’ll rely mostly on your voice. You can redo this in Settings.'}
                </>
              )}
            </p>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            {calibration === 'done' ? (
              <button type="button" className="btn btn-primary btn-block" onClick={onDone}>
                Continue
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-block"
                disabled={calibration !== 'idle'}
                onClick={() => void calibrate()}
              >
                <Mic size={16} strokeWidth={1.8} />
                {calibration === 'idle' ? 'Start reading' : 'One moment…'}
              </button>
            )}
            {calibration !== 'done' && (
              <button
                type="button"
                className="btn btn-ghost btn-block picker-secondary"
                disabled={busy}
                onClick={() => void switchToText()}
              >
                Use text only instead
              </button>
            )}
            {onCancel && calibrateFor && calibration !== 'done' && (
              <button type="button" className="btn btn-ghost btn-block picker-secondary" onClick={onCancel}>
                Cancel
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
