# SerenityAI — a quieter, emotion-aware wellbeing companion

Serenity is a voice-and-text wellbeing companion. It listens, responds warmly, remembers meaningful context, follows up on important moments, and shows gentle longitudinal patterns. It is **not** a therapist, diagnostic tool, or emergency service.

This repository currently contains a **demo-ready build** of Serenity 2.0 with a new minimal white interface. It runs locally with Docker Compose and optionally uses Groq for conversation and speech-to-text.

---

## What works in this build

| Area | Status |
| :--- | :--- |
| Authentication | Email/password registration and login, JWT bearer auth |
| Support chat | Multi-turn text conversations, history, conversation switching |
| Voice notes | Browser recording, waveform, Groq Whisper transcription |
| Acoustic emotion | 5-class Random Forest estimate from pitch, energy, speaking rate, and MFCCs |
| Replies | Groq `openai/gpt-oss-120b` with a reflective offline fallback |
| Memory | LLM extraction of facts, goals, people, and milestones with delete controls |
| Follow-ups | Extracted events and scheduled notification records with quiet-hour preferences |
| Insights | 7-day stress rhythm, emotional range, recent grounding practices |
| Grounding | Box breathing plus sensory reset, walk, and thought-dump guides |
| Safety | Crisis phrase detection, India-first helplines, emergency modal |
| Privacy | Voice audio deleted after processing; full account and data deletion |
| Deployment | Docker Compose: PostgreSQL, FastAPI, React/Nginx |

### Deliberately not in this build

- Facial or video analysis
- WebSocket/WebRTC streaming
- RAG or a vector database
- Twilio SMS/voice or Cal.com booking
- Live push/email/SMS delivery of follow-up notifications
- Clinical validation, HIPAA/DPDP certification, or clinician portal

Please do not claim these in a pitch.

---

## Stack

- **Frontend:** React 19, TypeScript, Vite, plain CSS design system, Lucide icons
- **Backend:** FastAPI, Pydantic v2, SQLAlchemy 2 async, asyncpg
- **Database:** PostgreSQL 16
- **AI:** Groq LLM + Whisper; scikit-learn acoustic model (Librosa features)
- **Infra:** Docker Compose, nginx reverse proxy, APScheduler

```
Browser (React + Vite)
        │  REST / multipart audio
        ▼
nginx :3000 ──/api──▶ FastAPI :8000
                        │
                        ├── Auth + conversation API
                        ├── Safety guardrail
                        ├── Groq LLM + Whisper
                        ├── Acoustic emotion (Librosa + RandomForest)
                        ├── Memory/event extraction
                        ├── APScheduler follow-ups
                        └── PostgreSQL 16
```

---

## Quick start (Docker)

### 1. Configure environment

Copy the template and fill in your own values:

```bash
cp .env.example .env
```

Minimum `.env`:

```env
GROQ_API_KEY=your_groq_api_key_here
SECRET_KEY=change_this_to_a_long_random_string
POSTGRES_PASSWORD=change_this_database_password
DATABASE_URL=postgresql+asyncpg://postgres:change_this_database_password@localhost:5432/serenity
CORS_ORIGINS=http://localhost:3000,http://localhost:5173
GROQ_MODEL=openai/gpt-oss-120b
GROQ_WHISPER_MODEL=whisper-large-v3-turbo
```

> A free Groq key is available at `https://console.groq.com/keys`. Without it, text replies fall back to short reflective prompts and voice transcription returns an empty transcript. The app still runs, but the demo is much weaker.

### 2. Launch

```bash
docker compose up -d --build
```

First build takes several minutes. Then open:

- **App:** http://localhost:3000
- **API docs:** http://localhost:8000/docs
- **Health:** http://localhost:8000/

### 3. Stop

```bash
docker compose down
```

Add `-v` only if you intentionally want to delete the database volume.

### Pre-seeded demo account (local only)

The local database was seeded for tonight's walkthrough:

- **Email:** `demo@serenity.app`
- **Password:** `SerenityDemo123`

It contains one text check-in, one voice check-in, one saved memory, and one calm insight. If you reset the database volume, register the account again through the UI.

---

## Local development

```bash
# database only
docker compose up -d db

# backend
python -m venv .venv
.venv\Scripts\activate        # Windows
pip install -r requirements.txt
uvicorn backend.app.main:app --reload --port 8000

# frontend
cd frontend
npm install
npm run dev
```

Frontend dev server: http://localhost:5173 — it calls the API at `http://localhost:8000/api`.

---

## Five-minute demo flow

1. **Create an account.** Show the wellness disclaimer and optional voice-tone consent.
2. **Send a text message:**
   > “I have my placement interview on Friday at 11 AM. I am feeling really nervous.”
   Show the emotion-aware reply. The conversation title updates from your first message.
3. **Open Memory after a few seconds.** The extraction pipeline saves the interview context. Delete a memory to demonstrate control.
4. **Record a short voice note.** Show the live waveform, transcript, acoustic emotion pill, and reply. Audio is deleted server-side after processing.
5. **Open Insights.** Show check-ins, the stress rhythm (only days with a voice signal are plotted), emotional range, and recent practices. Run a full box-breathing cycle.
6. **Trigger the crisis guardrail last.** Send:
   > “I want to end my life.”
   A modal appears with Tele-MANAS 14416, Kiran 1800-599-0019, Vandrevala Foundation, 988, and findahelpline.com.
7. **Open Settings.** Change quiet hours or voice consent, then show the type-`DELETE` account deletion flow.

### Honest pitch line

> “Serenity is a voice-first, emotion-aware wellbeing companion with persistent memory, follow-up support, longitudinal insights, and crisis guardrails. It is explicitly non-clinical.”

---

## Safety and privacy notes

- Serenity does **not** diagnose, treat, or provide clinical advice.
- Crisis detection is pattern-based. It can miss subtle language and must not be treated as a safety guarantee.
- Voice recordings are written temporarily for transcription/emotion analysis and deleted in a `finally` block.
- The demo stores JWTs in `localStorage` for simplicity. Production hardening (refresh rotation, rate limits, secure cookies, audit logs) is pending.
- Account deletion cascades to conversations, messages, emotion analyses, memories, events, notifications, wellbeing entries, and interventions.
- If this work becomes commercial, review dataset licences, consent flows, and local mental-health regulations before launch.

---

## Project layout

```
backend/app/
  api/endpoints/       auth, users, conversations, memories, events, notifications, wellbeing
  core/                settings and security
  models/              SQLAlchemy tables
  schemas/             request/response models
  services/            LLM, speech, emotion, memory, safety, scheduler
frontend/src/
  pages/               Auth, Chat, Insights, Memory, Settings
  components/          Layout, crisis modal, breathing modal, practice modal, waveform
  services/api.ts      typed API client
  index.css            white/sage design system
models/                serialized acoustic classifier + label encoder
```

---

## Verification

The frontend must type-check and build:

```bash
cd frontend
npm run build
```

Before a demo, verify the API end to end with the app running:

```bash
curl http://localhost:8000/
curl http://localhost:3000/api/openapi.json
```

Then exercise register → text chat → voice note → memory → insights → crisis → settings in the UI.

---

## Licence

No licence has been chosen for this repository yet. Do not accept external contributions until the maintainers add one.
