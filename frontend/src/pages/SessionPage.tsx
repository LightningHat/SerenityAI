import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Mic, MicOff, PhoneOff, Send, Video, VideoOff } from 'lucide-react';
import { Speaker } from '../audio/Speaker';
import { MIC_CONSTRAINTS, TurnRecorder } from '../audio/TurnRecorder';
import { CheckInFinale } from '../components/CheckInFinale';
import { CheckInReport } from '../components/CheckInReport';
import { Companion, type CompanionState } from '../components/Companion';
import { CrisisModal } from '../components/CrisisModal';
import { describeEmotion, EmotionMeter } from '../components/EmotionMeter';
import { Journey, STOP_TITLES, stopFor } from '../components/Journey';
import { VoiceWaveform } from '../components/VoiceWaveform';
import { CAMERA_CONSTRAINTS, FaceWatcher } from '../camera/FaceWatcher';
import { useLiveExpression, type LiveStatus } from '../camera/useLiveExpression';
import { useAuth } from '../context/AuthContext';
import { api, ApiError, type CheckInAnswer } from '../services/api';
import type { CheckIn } from '../types';

interface SessionPageProps {
  mode: 'voice' | 'video';
  /** Begin with the guided check-in instead of open conversation. */
  withCheckIn: boolean;
  onCheckInDone: () => void;
  onChangeMode: () => void;
}

type Status = 'idle' | 'connecting' | 'speaking' | 'listening' | 'thinking' | 'muted' | 'paused';

const STATUS_TEXT: Record<Status, string> = {
  idle: '',
  connecting: 'Connecting…',
  speaking: 'Serenity is speaking',
  listening: 'Listening…',
  thinking: 'Thinking…',
  muted: 'You’re muted',
  paused: 'Paused',
};

const COMPANION_STATE: Partial<Record<Status, CompanionState>> = {
  speaking: 'speaking',
  listening: 'listening',
  thinking: 'thinking',
};

const LIVE_TEXT: Record<LiveStatus, string> = {
  starting: 'Looking for your face…',
  reading: '',
  'no-face': 'I can’t see your face',
  unavailable: 'Not available right now',
};

/** Scores from which the live display names an expression, and from which it says "maybe". */
const LIVE_SURE = 0.7;
const LIVE_MAYBE = 0.45;
/** The same for a whole spoken answer. These match the server. */
const TURN_SURE = 0.6;
const TURN_MAYBE = 0.4;

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 5 ? 'Hello' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/** The top emotion, if its score is high enough to act on. */
function clearEmotion(scores: Record<string, number> | null, sure: number): string | null {
  const top = scores && Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= sure ? top[0] : null;
}

interface Live {
  context: AudioContext;
  speaker: Speaker;
  recorder: TurnRecorder;
  stream: MediaStream;
}

export function SessionPage({ mode, withCheckIn, onCheckInDone, onChangeMode }: SessionPageProps) {
  const [live, setLive] = useState<Live | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [caption, setCaption] = useState('');
  const [heard, setHeard] = useState('');
  const [turnScores, setTurnScores] = useState<Record<string, number> | null>(null);
  const [checkIn, setCheckIn] = useState<CheckIn | null>(null);
  const [finished, setFinished] = useState<CheckIn | null>(null);
  const [report, setReport] = useState<CheckIn | null>(null);
  const [watcher, setWatcher] = useState<FaceWatcher | null>(null);
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [crisisOpen, setCrisisOpen] = useState(false);

  const { user } = useAuth();
  // Paused behind the closing screens, where nobody can see the reading.
  const expression = useLiveExpression(finished || report ? null : watcher);

  const liveRef = useRef<Live | null>(null);
  const cameraRef = useRef<MediaStream | null>(null);
  const watcherRef = useRef<FaceWatcher | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mutedRef = useRef(false);
  // Each run of the conversation gets a number; a stale run stops at its next step.
  const runRef = useRef(0);
  const wakeRef = useRef<(() => void) | null>(null);
  const tapRef = useRef<((choice: number) => void) | null>(null);
  const conversationRef = useRef<string | null>(null);
  const checkInRef = useRef<CheckIn | null>(null);
  const crisisClosedRef = useRef(false);

  const stopCamera = useCallback(() => {
    watcherRef.current?.close();
    watcherRef.current = null;
    setWatcher(null);
    cameraRef.current?.getTracks().forEach((track) => track.stop());
    cameraRef.current = null;
    setCamera(null);
  }, []);

  const hangUp = useCallback(() => {
    runRef.current += 1;
    const current = liveRef.current;
    liveRef.current = null;
    if (current) {
      current.speaker.stop();
      current.recorder.close();
      current.stream.getTracks().forEach((track) => track.stop());
    }
    wakeRef.current?.();
    stopCamera();
    setLive(null);
    setStatus('idle');
    void current?.context.close().catch(() => undefined);
  }, [stopCamera]);

  useEffect(() => hangUp, [hangUp]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = camera;
    }
    // The report replaces the stage, so the picture has to be reconnected after it.
  }, [camera, live, report]);

  /** Waits until something calls wake(): unmuting, trying again, or closing a dialog. */
  const waitForWake = () =>
    new Promise<void>((resolve) => {
      wakeRef.current = () => {
        wakeRef.current = null;
        resolve();
      };
    });

  const updateCheckIn = (next: CheckIn | null) => {
    checkInRef.current = next;
    setCheckIn(next);
  };

  /** One answer from the user: speech, or a tapped option during the check-in. */
  const hear = async (current: Live, run: number): Promise<CheckInAnswer | null> => {
    while (run === runRef.current) {
      if (mutedRef.current) {
        setStatus('muted');
        const tapped = await Promise.race([
          waitForWake().then(() => null),
          new Promise<number>((resolve) => {
            tapRef.current = resolve;
          }),
        ]);
        if (tapped !== null) {
          return { choice: tapped };
        }
        continue;
      }
      setStatus('listening');
      let choice: number | null = null;
      tapRef.current = (value) => {
        choice = value;
        current.recorder.cancel();
      };
      const audio = await current.recorder.listen({ onSpeechStart: () => watcherRef.current?.begin() });
      const face = (await watcherRef.current?.end()) ?? null;
      tapRef.current = null;
      if (choice !== null) {
        return { choice };
      }
      if (audio) {
        return { recording: { audio, face } };
      }
    }
    return null;
  };

  /** Waits for wake(), or for `ms` to pass, whichever comes first. */
  const waitForWakeOrTimeout = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = window.setTimeout(() => {
        wakeRef.current = null;
        resolve();
      }, ms);
      wakeRef.current = () => {
        window.clearTimeout(timer);
        wakeRef.current = null;
        resolve();
      };
    });

  /**
   * Runs a request, explaining failures. A request that failed for a passing reason
   * (rate limit, server or network trouble) is sent again with the same recording,
   * so the user does not have to repeat themselves.
   */
  const attempt = async <T,>(run: number, action: () => Promise<T>): Promise<T | null> => {
    for (let tries = 0; run === runRef.current; tries += 1) {
      setStatus('thinking');
      try {
        const result = await action();
        setNotice(null);
        return result;
      } catch (err) {
        if (run !== runRef.current) {
          return null;
        }
        setNotice(err instanceof Error ? err.message : 'Something went wrong.');
        const code = err instanceof ApiError ? err.status : 0;
        if (code === 422 || code === 400 || code === 413) {
          // Nothing usable was heard: listen again.
          return null;
        }
        setStatus('paused');
        if (code === 429 && tries < 3) {
          // Rate limits pass on their own; retry automatically, or now if the user asks.
          await waitForWakeOrTimeout(15_000 * (tries + 1));
        } else {
          await waitForWake();
        }
        if (run !== runRef.current) {
          return null;
        }
        setNotice(null);
      }
    }
    return null;
  };

  const runCheckIn = async (current: Live, run: number) => {
    let state: CheckIn | null = null;
    while (!state && run === runRef.current) {
      state = await attempt(run, () => api.startCheckIn(mode));
    }
    let ask = true;
    while (state && run === runRef.current) {
      const asking: CheckIn = state;
      updateCheckIn(asking);
      setCaption(asking.prompt);
      const early: CheckInAnswer = {};
      if (ask) {
        setStatus('speaking');
        // Someone who has read the question need not wait for it to be spoken.
        tapRef.current = (choice) => {
          early.choice = choice;
          current.speaker.stop();
        };
        await current.speaker.speak(asking.prompt, (index) => api.getCheckInSpeech(asking.id, index));
        tapRef.current = null;
      }
      ask = false;
      const tapped = early.choice !== undefined;
      const answer = run !== runRef.current ? null : tapped ? early : await hear(current, run);
      if (!answer || run !== runRef.current) {
        return;
      }
      const next = await attempt(run, () => api.answerCheckIn(asking, answer));
      if (run !== runRef.current) {
        return;
      }
      if (!next) {
        continue;
      }
      setHeard(next.transcript ?? '');
      if (next.emotion_scores) {
        setTurnScores(next.emotion_scores);
      }
      if (next.status === 'stopped_crisis') {
        updateCheckIn(null);
        setCaption('');
        setCrisisOpen(true);
        setStatus('paused');
        await waitForWake();
        break;
      }
      if (next.status === 'completed' && next.report) {
        updateCheckIn(null);
        onCheckInDone();
        setCaption(next.prompt);
        setStatus('speaking');
        await current.speaker.speak(next.prompt, (index) => api.getCheckInSpeech(next.id, index));
        if (run !== runRef.current) {
          return;
        }
        setFinished(next);
        setStatus('paused');
        await waitForWake();
        break;
      }
      if (next.needs_choice) {
        setNotice('I’m not sure which of these you meant. Tap the closest one, or say it again.');
      } else {
        ask = true;
      }
      state = next;
    }
    if (run === runRef.current) {
      onCheckInDone();
    }
  };

  const runConversation = async (current: Live, run: number) => {
    setHeard('');
    setCaption('I’m here. What would you like to talk about?');
    while (run === runRef.current) {
      const answer = await hear(current, run);
      const recording = answer?.recording;
      if (!recording) {
        continue;
      }
      const reply = await attempt(run, async () => {
        conversationRef.current ??= (await api.createConversation(mode === 'video' ? 'Video session' : 'Voice session')).id;
        return api.sendVoiceMessage(conversationRef.current, recording);
      });
      if (!reply || run !== runRef.current) {
        continue;
      }
      setHeard(reply.user_message.text);
      setTurnScores(reply.user_message.emotion_analysis?.probabilities_json ?? null);
      setCaption(reply.assistant_message.text);
      setCrisisOpen(reply.is_crisis);
      setStatus('speaking');
      const { conversation_id: conversationId, id } = reply.assistant_message;
      await current.speaker.speak(reply.assistant_message.text, (index) =>
        api.getReplySpeech(conversationId, id, index),
      );
      if (reply.is_crisis && run === runRef.current) {
        // Closing the helpline list wakes the session; it may already be closed.
        setStatus('paused');
        if (crisisClosedRef.current) {
          crisisClosedRef.current = false;
        } else {
          await waitForWake();
          crisisClosedRef.current = false;
        }
      }
    }
  };
  const start = async () => {
    const run = runRef.current + 1;
    runRef.current = run;
    setNotice(null);
    setStatus('connecting');
    const context = new AudioContext();
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
      await context.resume();
      const recorder = await TurnRecorder.create(context, stream);
      if (run !== runRef.current) {
        throw new Error('The session was closed.');
      }
      const current: Live = { context, speaker: new Speaker(context), recorder, stream };
      liveRef.current = current;
      setLive(current);
      if (mode === 'video') {
        await startCamera(run);
      }
      if (withCheckIn) {
        await runCheckIn(current, run);
      }
      if (run === runRef.current) {
        await runConversation(current, run);
      }
    } catch (err) {
      console.error('The session could not continue:', err);
      if (!liveRef.current) {
        stream?.getTracks().forEach((track) => track.stop());
        void context.close().catch(() => undefined);
      }
      if (run === runRef.current) {
        hangUp();
        setNotice(
          err instanceof DOMException
            ? 'Serenity could not use your microphone. Allow access in your browser and try again, or change to text only.'
            : 'The session stopped unexpectedly. Please start it again.',
        );
      }
    }
  };

  const startCamera = async (run: number) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: CAMERA_CONSTRAINTS });
      if (run !== runRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      cameraRef.current = stream;
      setCamera(stream);
      void FaceWatcher.create(stream).then(
        (watcher) => {
          // The camera may have been switched off while the detector was loading.
          if (cameraRef.current === stream) {
            watcherRef.current = watcher;
            setWatcher(watcher);
          } else {
            watcher.close();
          }
        },
        (err) => console.warn('Face detection is unavailable; using voice only:', err),
      );
    } catch {
      setNotice('Your camera isn’t available, so we’ll carry on with voice.');
    }
  };

  const sendNow = () => {
    if (liveRef.current?.recorder.finish()) {
      setNotice(null);
    } else {
      setNotice(
        'I didn’t hear anything yet. Speak, then press Send now. If this keeps happening, check that the right microphone is selected and not muted.',
      );
    }
  };

  const toggleMute = () => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    if (next) {
      liveRef.current?.recorder.cancel();
    } else if (status === 'muted') {
      wakeRef.current?.();
    }
  };

  const skipCheckIn = () => {
    const current = liveRef.current;
    const active = checkInRef.current;
    if (active) {
      void api.skipCheckIn(active.id).catch(() => undefined);
    }
    updateCheckIn(null);
    setNotice(null);
    onCheckInDone();
    if (!current) {
      return;
    }
    runRef.current += 1;
    const run = runRef.current;
    current.speaker.stop();
    current.recorder.cancel();
    wakeRef.current?.();
    void runConversation(current, run);
  };

  const closeCrisis = () => {
    setCrisisOpen(false);
    if (wakeRef.current) {
      wakeRef.current();
    } else {
      crisisClosedRef.current = true;
      liveRef.current?.speaker.stop();
    }
  };

  const showReport = async () => {
    const done = finished;
    if (!done) {
      return;
    }
    // Asks again because the picture was added after this report was made.
    setReport(await api.getCheckIn(done.id).catch(() => done));
    setFinished(null);
  };

  const continueAfterReport = () => {
    setReport(null);
    wakeRef.current?.();
  };

  if (report?.report) {
    return (
      <div className="page">
        <header className="page-head">
          <h1 className="page-title">Your report</h1>
          <button type="button" className="btn btn-primary" onClick={continueAfterReport}>
            Continue talking
          </button>
        </header>
        <CheckInReport report={report.report} checkInId={report.id} hasPhoto={report.has_photo} celebrate />
      </div>
    );
  }

  const inCheckIn = checkIn !== null;
  const mood = expression.scores ? clearEmotion(expression.scores, LIVE_SURE) : clearEmotion(turnScores, TURN_SURE);
  const firstName = user?.name.split(' ')[0];

  return (
    <div className="page session-page">
      <header className="page-head">
        <div>
          <span className="eyebrow">
            {inCheckIn ? 'Your check-in' : mode === 'video' ? 'Video + voice' : 'Voice only'}
          </span>
          <h1 className="page-title">{checkIn ? STOP_TITLES[stopFor(checkIn.step)] : 'Talk with Serenity'}</h1>
        </div>
        <div className="session-head-actions">
          {(inCheckIn || (withCheckIn && !live)) && (
            <button type="button" className="btn btn-ghost" onClick={skipCheckIn}>
              Skip check-in
            </button>
          )}
          {!live && (
            <button type="button" className="btn btn-ghost" onClick={onChangeMode}>
              Change mode
            </button>
          )}
        </div>
      </header>

      {checkIn && <Journey current={stopFor(checkIn.step)} />}

      <section className={`stage ${mode === 'video' ? 'stage-video' : ''} ${live ? '' : 'stage-waiting'}`} aria-label="Session">
        <div className="stage-tile stage-companion">
          <Companion state={COMPANION_STATE[status] ?? 'idle'} emotion={mood} speaker={live?.speaker} />
          {!live && (
            <div className="stage-start">
              <h2 className="chat-empty-title">
                {greeting()}
                {firstName && `, ${firstName}`}
              </h2>
              <p className="chat-empty-copy">
                {withCheckIn
                  ? 'Let’s catch up for a few minutes. We’ll talk, take a breath together, and finish with a report that’s yours to keep.'
                  : 'Speak naturally. Serenity replies after you pause.'}
              </p>
              <button
                type="button"
                className="btn btn-primary"
                disabled={status === 'connecting'}
                onClick={() => void start()}
              >
                {status === 'connecting' ? 'Connecting…' : 'Start session'}
              </button>
            </div>
          )}
          <span className="stage-label">Serenity · AI companion</span>
        </div>

        {mode === 'video' && (
          <div className="stage-side">
            <div className="stage-tile">
              {camera ? (
                <video ref={videoRef} className="stage-camera" autoPlay playsInline muted />
              ) : (
                <div className="stage-camera-off">
                  <VideoOff size={22} strokeWidth={1.6} />
                  <span>Your camera is off</span>
                </div>
              )}
              <span className="stage-label">You</span>
            </div>
            {camera && (
              <EmotionMeter
                live
                title="Live expression"
                scores={expression.scores}
                waiting={LIVE_TEXT[expression.status]}
                sure={LIVE_SURE}
                maybe={LIVE_MAYBE}
              />
            )}
          </div>
        )}
      </section>

      {live && (
        <section className="session-panel">
          <div className="session-status">
            <span className={`status-dot status-${status}`} aria-hidden="true" />
            <span role="status">{STATUS_TEXT[status]}</span>
            {status === 'listening' && <VoiceWaveform active stream={live.stream} />}
            {mode === 'video' && turnScores && (
              <span className="emotion-pill" title="An automatic estimate from your voice and face. It can be wrong.">
                Last answer: {describeEmotion(turnScores, TURN_SURE, TURN_MAYBE)}
              </span>
            )}
          </div>

          <div aria-live="polite">
            <p key={caption} className="session-caption caption-in">
              {caption}
            </p>
          </div>
          {checkIn?.kind === 'scale' && (
            <div className="scale-options">
              {checkIn.options.map((option, index) => (
                <button
                  key={option}
                  type="button"
                  className="suggestion"
                  disabled={status !== 'listening' && status !== 'muted' && status !== 'speaking'}
                  onClick={() => tapRef.current?.(index)}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
          {heard && <p className="session-heard">You said: “{heard}”</p>}
          {mode === 'voice' && (
            <EmotionMeter
              title="How you sounded"
              scores={turnScores}
              waiting="After your next answer"
              sure={TURN_SURE}
              maybe={TURN_MAYBE}
            />
          )}
        </section>
      )}

      {notice && (
        <div className="inline-error session-notice" role="alert">
          <AlertCircle size={15} strokeWidth={1.9} />
          <span>{notice}</span>
          {status === 'paused' && !crisisOpen && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => wakeRef.current?.()}>
              Try again
            </button>
          )}
        </div>
      )}

      {live && (
        <div className="session-controls">
          <button type="button" className="icon-btn" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'}>
            {muted ? <MicOff size={17} /> : <Mic size={17} />}
          </button>
          {mode === 'video' && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => (camera ? stopCamera() : void startCamera(runRef.current))}
              aria-label={camera ? 'Turn camera off' : 'Turn camera on'}
            >
              {camera ? <Video size={17} /> : <VideoOff size={17} />}
            </button>
          )}
          {status === 'speaking' ? (
            <button type="button" className="btn btn-ghost" onClick={() => live.speaker.stop()}>
              Stop speaking
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" disabled={status !== 'listening'} onClick={sendNow}>
              <Send size={14} /> Send now
            </button>
          )}
          <button type="button" className="icon-btn icon-btn-danger" onClick={hangUp} aria-label="End session">
            <PhoneOff size={17} />
          </button>
        </div>
      )}

      <p className="composer-note">
        Serenity is an AI companion, not a therapist or emergency service. Emotion is an estimate from your
        {mode === 'video' ? ' voice and small face pictures, about one a second, which are never saved.' : ' voice.'}
      </p>

      {finished && <CheckInFinale checkInId={finished.id} stream={camera} onDone={() => void showReport()} />}
      <CrisisModal open={crisisOpen} onClose={closeCrisis} />
    </div>
  );
}
