import type {
  AuthResponse,
  ChatResponse,
  Conversation,
  Intervention,
  Memory,
  User,
  UserPreference,
  WellbeingSummary,
} from '../types';

const TOKEN_KEY = 'serenity_token';

function resolveApiBase(): string {
  const configured = import.meta.env.VITE_API_URL as string | undefined;
  if (configured) {
    return `${configured.replace(/\/$/, '')}/api`;
  }
  // In local dev, Vite serves the UI without an API proxy; point at FastAPI directly.
  // In the Docker/nginx build, requests stay same-origin and nginx proxies /api.
  if (import.meta.env.DEV) {
    return 'http://localhost:8000/api';
  }
  return '/api';
}

const API_BASE = resolveApiBase();

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers ?? {});
  const token = getToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body !== undefined && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch {
    throw new Error('Cannot reach the Serenity backend. Make sure the local server is running on port 8000.');
  }

  if (!response.ok) {
    let detail = 'Something went wrong. Please try again.';
    try {
      const payload = await response.json();
      if (typeof payload?.detail === 'string') {
        detail = payload.detail;
      } else if (Array.isArray(payload?.detail)) {
        detail = payload.detail.map((item: { msg?: string }) => item.msg ?? 'Invalid input').join(', ');
      }
    } catch {
      // Keep the generic error message.
    }
    if (response.status === 401) {
      clearToken();
    }
    throw new Error(detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
  timezone?: string;
  notifications_enabled?: boolean;
  quiet_start?: string;
  quiet_end?: string;
  voice_analysis_enabled?: boolean;
  preferred_mode?: string;
}

export const api = {
  register(payload: RegisterPayload): Promise<AuthResponse> {
    return request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(email: string, password: string): Promise<AuthResponse> {
    return request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  getMe(): Promise<User> {
    return request<User>('/auth/me');
  },

  updatePreferences(data: Partial<UserPreference>): Promise<UserPreference> {
    return request<UserPreference>('/users/preferences', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  deleteAllData(): Promise<{ message: string }> {
    return request<{ message: string }>('/users/data', { method: 'DELETE' });
  },

  getConversations(): Promise<Conversation[]> {
    return request<Conversation[]>('/conversations');
  },

  createConversation(title = 'New conversation'): Promise<Conversation> {
    return request<Conversation>('/conversations', {
      method: 'POST',
      body: JSON.stringify({ title }),
    });
  },

  getConversation(id: string): Promise<Conversation> {
    return request<Conversation>(`/conversations/${id}`);
  },

  sendTextMessage(conversationId: string, text: string): Promise<ChatResponse> {
    return request<ChatResponse>(`/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },

  sendVoiceMessage(conversationId: string, audio: Blob, filename: string): Promise<ChatResponse> {
    const form = new FormData();
    form.append('audio_file', audio, filename);
    return request<ChatResponse>(`/conversations/${conversationId}/voice`, {
      method: 'POST',
      body: form,
    });
  },

  getMemories(): Promise<Memory[]> {
    return request<Memory[]>('/memories');
  },

  deleteMemory(id: string): Promise<{ message: string }> {
    return request<{ message: string }>(`/memories/${id}`, { method: 'DELETE' });
  },

  getWeeklyInsights(): Promise<WellbeingSummary> {
    return request<WellbeingSummary>('/insights/weekly');
  },

  startIntervention(typeName: string): Promise<Intervention> {
    return request<Intervention>(`/insights/interventions/start?type_name=${encodeURIComponent(typeName)}`, {
      method: 'POST',
    });
  },

  submitInterventionFeedback(
    id: string,
    feedback: { completed: boolean; before_rating?: number; after_rating?: number; feedback_notes?: string },
  ): Promise<Intervention> {
    return request<Intervention>(`/insights/interventions/${id}/feedback`, {
      method: 'POST',
      body: JSON.stringify(feedback),
    });
  },
};
