import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Leaf, Mic, Plus, Send, Square, X } from 'lucide-react';
import { CrisisModal } from '../components/CrisisModal';
import { VoiceWaveform } from '../components/VoiceWaveform';
import { api } from '../services/api';
import type { Conversation, Message } from '../types';

const CRISIS_MARKERS = /988|findahelpline|Tele-MANAS|14416|741741|Kiran Mental Health/i;
const MAX_RECORDING_SECONDS = 90;

const SUGGESTIONS = [
  'I have a big presentation tomorrow and I am nervous.',
  'I have been sleeping badly this week.',
  'I feel calmer today and want to reflect on why.',
];

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function recordingExtension(mimeType: string): string {
  if (mimeType.includes('mp4')) {
    return 'mp4';
  }
  if (mimeType.includes('ogg')) {
    return 'ogg';
  }
  return 'webm';
}

export function ChatPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [crisisOpen, setCrisisOpen] = useState(false);

  const [draft, setDraft] = useState('');
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceStream, setVoiceStream] = useState<MediaStream | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const discardRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const skipFetchRef = useRef<string | null>(null);

  const scrollToBottom = useCallback(() => {
    const node = scrollRef.current;
    if (node) {
      node.scrollTop = node.scrollHeight;
    }
  }, []);

  useEffect(() => {
    api
      .getConversations()
      .then((items) => {
        setConversations(items);
        if (items.length > 0) {
          setActiveId(items[0].id);
        }
      })
      .catch(() => {
        // A missing history should not block a new conversation.
      });
  }, []);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    if (skipFetchRef.current === activeId) {
      skipFetchRef.current = null;
      setLoadingMessages(false);
      return;
    }
    setLoadingMessages(true);
    setError(null);
    api
      .getConversation(activeId)
      .then((conversation) => {
        setMessages(conversation.messages ?? []);
      })
      .catch((err: Error) => {
        setError(err.message);
        setMessages([]);
      })
      .finally(() => setLoadingMessages(false));
  }, [activeId]);

  useEffect(() => {
    scrollToBottom();
  }, [messages, sending, recording, scrollToBottom]);

  const stopTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setVoiceStream(null);
  }, []);

  useEffect(() => {
    return () => {
      stopTimer();
      discardRef.current = true;
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
      }
      stopStream();
    };
  }, [stopStream]);

  const refreshConversations = async () => {
    try {
      const items = await api.getConversations();
      setConversations(items);
    } catch {
      // Keep the current list if a refresh fails.
    }
  };

  const ensureConversation = async (firstText: string): Promise<string> => {
    if (activeId) {
      return activeId;
    }
    const created = await api.createConversation(firstText.slice(0, 45));
    skipFetchRef.current = created.id;
    setConversations((current) => [created, ...current]);
    setActiveId(created.id);
    return created.id;
  };

  const appendReply = (reply: { user_message: Message; assistant_message: Message }) => {
    setMessages((current) => [...current, reply.user_message, reply.assistant_message]);
    if (CRISIS_MARKERS.test(reply.assistant_message.text)) {
      setCrisisOpen(true);
    }
  };

  const handleSendText = async () => {
    const text = draft.trim();
    if (!text || sending || recording) {
      return;
    }
    setSending(true);
    setError(null);
    setDraft('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    try {
      const conversationId = await ensureConversation(text);
      const reply = await api.sendTextMessage(conversationId, text);
      appendReply(reply);
      void refreshConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send that message.');
      setDraft(text);
    } finally {
      setSending(false);
    }
  };

  const stopRecording = (discard: boolean) => {
    discardRef.current = discard;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
  };

  const startRecording = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setVoiceStream(stream);

      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = mimeCandidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      discardRef.current = false;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        stopTimer();
        const discarded = discardRef.current;
        const recordedType = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: recordedType });
        chunksRef.current = [];
        setRecording(false);
        setRecordingSeconds(0);
        stopStream();

        if (discarded || blob.size < 1000) {
          return;
        }

        setSending(true);
        setError(null);
        try {
          const conversationId = await ensureConversation('Voice note');
          const reply = await api.sendVoiceMessage(
            conversationId,
            blob,
            `voice-note.${recordingExtension(recordedType)}`,
          );
          appendReply(reply);
          void refreshConversations();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not process that voice note.');
        } finally {
          setSending(false);
        }
      };

      recorder.start();
      setRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((seconds) => {
          if (seconds + 1 >= MAX_RECORDING_SECONDS) {
            stopRecording(false);
            return MAX_RECORDING_SECONDS;
          }
          return seconds + 1;
        });
      }, 1000);
    } catch {
      stopStream();
      setError('Microphone access was blocked. Allow microphone permissions in your browser and try again.');
    }
  };

  const startNewConversation = () => {
    setActiveId(null);
    setMessages([]);
    setError(null);
    setDraft('');
    textareaRef.current?.focus();
  };

  const activeConversation = conversations.find((item) => item.id === activeId);
  const hasMessages = messages.length > 0;
  const minutes = Math.floor(recordingSeconds / 60);
  const seconds = String(recordingSeconds % 60).padStart(2, '0');

  return (
    <div className="page chat-page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Support session</span>
          <h1 className="page-title">
            {activeConversation ? activeConversation.title : 'Chat'}
          </h1>
        </div>
        <button type="button" className="btn btn-ghost" onClick={startNewConversation}>
          <Plus size={16} strokeWidth={1.8} />
          <span>New</span>
        </button>
      </header>

      {conversations.length > 0 && (
        <div className="conv-strip" role="tablist" aria-label="Recent conversations">
          {conversations.map((conversation) => (
            <button
              key={conversation.id}
              type="button"
              role="tab"
              aria-selected={conversation.id === activeId}
              className={`conv-pill ${conversation.id === activeId ? 'active' : ''}`}
              onClick={() => setActiveId(conversation.id)}
            >
              {conversation.title || 'Conversation'}
            </button>
          ))}
        </div>
      )}

      <section className="chat-shell" aria-label="Conversation">
        <div className="chat-scroll" ref={scrollRef}>
          {loadingMessages ? (
            <p className="chat-status">Loading conversation…</p>
          ) : !hasMessages ? (
            <div className="chat-empty">
              <div className="chat-empty-mark">
                <Leaf size={22} strokeWidth={1.6} />
              </div>
              <h2 className="chat-empty-title">How are you feeling today?</h2>
              <p className="chat-empty-copy">
                Write a few lines or record a voice note. Serenity will listen, respond, and remember what
                matters for next time.
              </p>
              <div className="suggestions">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="suggestion"
                    onClick={() => {
                      setDraft(suggestion);
                      textareaRef.current?.focus();
                    }}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="message-list">
              {messages.map((message) => {
                const isUser = message.sender === 'user';
                return (
                  <article key={message.id} className={`message ${isUser ? 'message-user' : 'message-assistant'}`}>
                    <div className="message-meta">
                      {!isUser && (
                        <span className="message-author">
                          <Leaf size={13} strokeWidth={1.8} />
                          Serenity
                        </span>
                      )}
                      {isUser && <span className="message-author">You</span>}
                      {isUser && message.emotion_analysis && (
                        <span className="emotion-pill">{message.emotion_analysis.emotion}</span>
                      )}
                      <span className="message-time">{formatTime(message.created_at)}</span>
                    </div>
                    <div className="message-body">{message.text}</div>
                  </article>
                );
              })}
              {sending && (
                <article className="message message-assistant">
                  <div className="message-meta">
                    <span className="message-author">
                      <Leaf size={13} strokeWidth={1.8} />
                      Serenity
                    </span>
                  </div>
                  <div className="typing" aria-label="Serenity is thinking">
                    <span />
                    <span />
                    <span />
                  </div>
                </article>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="inline-error" role="alert">
            <AlertCircle size={15} strokeWidth={1.9} />
            <span>{error}</span>
          </div>
        )}

        <div className={`composer ${recording ? 'composer-recording' : ''}`}>
          {recording ? (
            <div className="recording-strip">
              <span className="recording-dot" aria-hidden="true" />
              <span className="recording-time">
                {minutes}:{seconds}
              </span>
              <VoiceWaveform active={recording} stream={voiceStream} />
              <button
                type="button"
                className="icon-btn"
                onClick={() => stopRecording(true)}
                aria-label="Discard voice note"
              >
                <X size={17} />
              </button>
            </div>
          ) : (
            <textarea
              ref={textareaRef}
              className="composer-input"
              placeholder="Message Serenity…"
              rows={1}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onInput={(event) => {
                const target = event.currentTarget;
                target.style.height = 'auto';
                target.style.height = `${Math.min(target.scrollHeight, 160)}px`;
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void handleSendText();
                }
              }}
              disabled={sending}
            />
          )}

          <div className="composer-actions">
            {recording ? (
              <button
                type="button"
                className="icon-btn icon-btn-danger"
                onClick={() => stopRecording(false)}
                aria-label="Stop and send voice note"
              >
                <Square size={15} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="icon-btn"
                onClick={() => void startRecording()}
                disabled={sending}
                aria-label="Record a voice note"
                title="Record a voice note"
              >
                <Mic size={17} strokeWidth={1.8} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn icon-btn-solid"
              onClick={() => void handleSendText()}
              disabled={sending || recording || !draft.trim()}
              aria-label="Send message"
            >
              <Send size={16} strokeWidth={1.9} />
            </button>
          </div>
        </div>

        <p className="composer-note">
          Serenity is a wellbeing companion, not a therapist or emergency service. Voice notes are transcribed
          to text and the audio is deleted after processing.
        </p>
      </section>

      <CrisisModal open={crisisOpen} onClose={() => setCrisisOpen(false)} />
    </div>
  );
}
