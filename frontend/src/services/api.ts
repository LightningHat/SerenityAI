import type {
  AuthResponse,
  ChatResponse,
  CheckIn,
  CheckInListItem,
  Conversation,
  Doctor,
  Intervention,
  Memory,
  SessionMode,
  User,
  UserPreference,
  WellbeingSummary,
} from '../types';

const TOKEN_KEY = 'serenity_token';

function resolveApiBase(): string {
  const configured = import.meta.env.VITE_API_URL as string | undefined;
  if (configured) {
    // Render's blueprint passes a bare host name ("serenity-backend.onrender.com").
    // Without a scheme the browser would treat it as a path on the frontend's own site.
    const base = /^https?:\/\//.test(configured) ? configured : `https://${configured}`;
    return `${base.replace(/\/$/, '')}/api`;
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

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function send(path: string, options: RequestInit = {}): Promise<Response> {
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
    throw new ApiError('Cannot reach Serenity. Check your connection and try again.', 0);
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
    if (response.status === 429 && detail === 'Something went wrong. Please try again.') {
      // nginx's own limit sends no JSON. The backend's 429 explains itself (e.g. Groq's limit).
      detail = 'Serenity is getting too many requests. Wait a moment and try again.';
    }
    throw new ApiError(detail, response.status);
  }
  return response;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await send(path, options);
  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

async function fetchSpeech(path: string): Promise<Blob | null> {
  const response = await send(path);
  return response.status === 204 ? null : response.blob();
}

/** A spoken turn, with a face crop in video mode. */
export interface Recording {
  audio: Blob;
  face?: Blob | null;
}

export interface Calibration {
  calibrated: boolean;
  face_calibrated: boolean;
}

function recordingForm({ audio, face }: Recording): FormData {
  const form = new FormData();
  form.append('audio_file', audio, 'turn.wav');
  if (face) {
    form.append('face_snapshot', face, 'face.jpg');
  }
  return form;
}

export interface CheckInAnswer {
  choice?: number;
  text?: string;
  recording?: Recording;
}

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
  timezone?: string;
  notifications_enabled?: boolean;
  quiet_start?: string;
  quiet_end?: string;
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

  sendVoiceMessage(conversationId: string, recording: Recording): Promise<ChatResponse> {
    return request<ChatResponse>(`/conversations/${conversationId}/voice`, {
      method: 'POST',
      body: recordingForm(recording),
    });
  },

  getReplySpeech(conversationId: string, messageId: string, index: number): Promise<Blob | null> {
    return fetchSpeech(`/conversations/${conversationId}/messages/${messageId}/speech/${index}`);
  },

  getCalibration(): Promise<Calibration> {
    return request<Calibration>('/users/voice-baseline');
  },

  saveCalibration(recording: Recording): Promise<Calibration> {
    return request<Calibration>('/users/voice-baseline', { method: 'PUT', body: recordingForm(recording) });
  },

  startCheckIn(mode: SessionMode): Promise<CheckIn> {
    return request<CheckIn>('/assessments', { method: 'POST', body: JSON.stringify({ mode }) });
  },

  answerCheckIn(checkIn: CheckIn, answer: CheckInAnswer): Promise<CheckIn> {
    const form = answer.recording ? recordingForm(answer.recording) : new FormData();
    form.append('step', checkIn.step);
    if (answer.choice !== undefined) {
      form.append('choice', String(answer.choice));
    }
    if (answer.text !== undefined) {
      form.append('text', answer.text);
    }
    return request<CheckIn>(`/assessments/${checkIn.id}/answer`, { method: 'POST', body: form });
  },

  skipCheckIn(id: string): Promise<CheckIn> {
    return request<CheckIn>(`/assessments/${id}/skip`, { method: 'POST' });
  },

  getCheckInSpeech(id: string, index: number): Promise<Blob | null> {
    return fetchSpeech(`/assessments/${id}/speech/${index}`);
  },

  getCheckIns(): Promise<CheckInListItem[]> {
    return request<CheckInListItem[]>('/assessments');
  },

  getCheckIn(id: string): Promise<CheckIn> {
    return request<CheckIn>(`/assessments/${id}`);
  },

  /** Reads one face for the live display. Nothing is stored. */
  readExpression(face: Blob): Promise<Record<string, number>> {
    const form = new FormData();
    form.append('face_snapshot', face, 'face.jpg');
    return request<Record<string, number>>('/emotion/live', { method: 'POST', body: form });
  },

  saveCheckInPhoto(id: string, photo: Blob): Promise<void> {
    const form = new FormData();
    form.append('photo', photo, 'photo.jpg');
    return request<void>(`/assessments/${id}/photo`, { method: 'PUT', body: form });
  },

  async getCheckInPhoto(id: string): Promise<Blob> {
    return (await send(`/assessments/${id}/photo`)).blob();
  },

  deleteCheckInPhoto(id: string): Promise<void> {
    return request<void>(`/assessments/${id}/photo`, { method: 'DELETE' });
  },

  getDoctors(focus: string[]): Promise<Doctor[]> {
    const query = new URLSearchParams(focus.map((item) => ['focus', item]));
    return request<Doctor[]>(`/doctors?${query}`);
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
