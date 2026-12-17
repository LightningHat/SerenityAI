export type View = 'chat' | 'reports' | 'insights' | 'memory' | 'settings';

export type SessionMode = 'text' | 'voice' | 'video';

export interface UserPreference {
  user_id: string;
  notifications_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
  voice_analysis_enabled: boolean;
  /** 'hybrid' means the user has not chosen yet. */
  preferred_mode: SessionMode | 'hybrid';
  updated_at?: string | null;
}

export interface User {
  id: string;
  name: string;
  email: string;
  timezone: string;
  created_at: string;
  preferences?: UserPreference | null;
}

export interface EmotionAnalysis {
  emotion: string;
  probabilities_json: Record<string, number>;
  model_version: string;
  created_at: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender: string;
  text: string;
  audio_url?: string | null;
  created_at: string;
  emotion_analysis?: EmotionAnalysis | null;
}

export interface Conversation {
  id: string;
  user_id: string;
  title: string;
  started_at: string;
  ended_at?: string | null;
  messages?: Message[];
}

export interface ChatResponse {
  user_message: Message;
  assistant_message: Message;
  detected_emotion?: string | null;
  is_crisis: boolean;
  extracted_memories_count: number;
  extracted_events_count: number;
}

export interface Memory {
  id: string;
  user_id: string;
  type: string;
  content: string;
  importance: number;
  expires_at?: string | null;
  source_message_id?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface WeeklyTrendItem {
  day: string;
  date: string;
  dominant_emotion: string;
  stress_level?: number | null;
  conversations_count: number;
}

export interface Intervention {
  id: string;
  user_id: string;
  type: string;
  title: string;
  description: string;
  recommended_at: string;
  completed_at?: string | null;
  before_rating?: number | null;
  after_rating?: number | null;
  feedback_notes?: string | null;
}

export interface WellbeingSummary {
  total_conversations: number;
  most_frequent_emotions: Record<string, number>;
  average_stress?: number | null;
  weekly_trends: WeeklyTrendItem[];
  recent_interventions: Intervention[];
  summary_text: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface CheckInReportData {
  score: number;
  max_score: number;
  band: 'minimal' | 'mild' | 'moderate' | 'severe';
  anxiety_score: number;
  low_mood_score: number;
  focus: string[];
  summary: string;
  next_steps: string[];
  emotions: Array<{ step: string; emotion: string; confidence: number; leaning?: string | null }>;
  answers: Array<{ question: string; answer: string }>;
}

export interface CheckIn {
  id: string;
  mode: SessionMode;
  status: 'in_progress' | 'completed' | 'skipped' | 'stopped_crisis';
  step: string;
  step_number: number;
  total_steps: number;
  prompt: string;
  kind: 'open' | 'scale';
  options: string[];
  created_at: string;
  transcript?: string | null;
  emotion?: string | null;
  emotion_scores?: Record<string, number> | null;
  needs_choice: boolean;
  crisis_reply?: string | null;
  report?: CheckInReportData | null;
  has_photo: boolean;
}

export interface CheckInListItem {
  id: string;
  status: CheckIn['status'];
  mode: SessionMode;
  created_at: string;
  band?: CheckInReportData['band'] | null;
  score?: number | null;
}

export interface Doctor {
  id: string;
  name: string;
  title: string;
  specialties: string[];
  languages: string[];
  approach: string;
  email: string;
  phone: string;
}
