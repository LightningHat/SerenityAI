import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Leaf, Plus, Send } from 'lucide-react';
import { CrisisModal } from '../components/CrisisModal';
import { api } from '../services/api';
import type { ChatResponse, Conversation, Message } from '../types';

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

export function ChatPage({ onChangeMode }: { onChangeMode: () => void }) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [crisisOpen, setCrisisOpen] = useState(false);

  const [draft, setDraft] = useState('');

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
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
  }, [messages, sending, scrollToBottom]);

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

  const appendReply = (reply: ChatResponse) => {
    setMessages((current) => [...current, reply.user_message, reply.assistant_message]);
    if (reply.is_crisis) {
      setCrisisOpen(true);
    }
  };

  const handleSendText = async () => {
    const text = draft.trim();
    if (!text || sending) {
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

  const startNewConversation = () => {
    setActiveId(null);
    setMessages([]);
    setError(null);
    setDraft('');
    textareaRef.current?.focus();
  };

  const activeConversation = conversations.find((item) => item.id === activeId);
  const hasMessages = messages.length > 0;

  return (
    <div className="page chat-page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Support session</span>
          <h1 className="page-title">
            {activeConversation ? activeConversation.title : 'Chat'}
          </h1>
        </div>
        <div className="session-head-actions">
          <button type="button" className="btn btn-ghost" onClick={onChangeMode}>
            Change mode
          </button>
          <button type="button" className="btn btn-ghost" onClick={startNewConversation}>
            <Plus size={16} strokeWidth={1.8} />
            <span>New</span>
          </button>
        </div>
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
                Write a few lines. Serenity will listen, respond, and remember what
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
                      {isUser && message.emotion_analysis && message.emotion_analysis.emotion !== 'unclear' && (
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

        <div className="composer">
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

          <div className="composer-actions">
            <button
              type="button"
              className="icon-btn icon-btn-solid"
              onClick={() => void handleSendText()}
              disabled={sending || !draft.trim()}
              aria-label="Send message"
            >
              <Send size={16} strokeWidth={1.9} />
            </button>
          </div>
        </div>

        <p className="composer-note">
          Serenity is a wellbeing companion, not a therapist or emergency service.
        </p>
      </section>

      <CrisisModal open={crisisOpen} onClose={() => setCrisisOpen(false)} />
    </div>
  );
}
