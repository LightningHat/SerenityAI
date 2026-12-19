# SerenityAI

**A wellbeing companion you can type to, talk to, or meet face to face.** Serenity listens, notices how you sound and look, guides you through a short check-in, and gives you a report to keep. Emotion detection runs on your own machine.

> Serenity is **not** a therapist, a diagnostic tool or an emergency service. If you are in danger, contact local emergency services. In India, Tele-MANAS is free on **14416**.

| Check-in | Breathing together | Report |
| :---: | :---: | :---: |
| ![Text check-in with the companion](docs/images/check-in.png) | ![Guided breathing](docs/images/breathe.png) | ![Check-in report](docs/images/report.png) |

**Contents:** [What it does](#what-it-does) · [What makes it different](#what-makes-it-different) · [Run it locally](#run-it-locally) · [Troubleshooting](#troubleshooting) · [How it works](#how-it-works) · [Accuracy](#how-accurate-is-the-emotion-detection) · [Privacy](#what-leaves-your-machine) · [Tests](#tests) · [Credits](#credits)

---

## What it does

1. **Pick how to talk.** Text only, voice only, or video + voice. You can change it at any time.
2. **Catch up with Serenity.** An animated companion speaks, listens hands-free and reacts to what you say.
3. **See your expression live.** In video mode, five bars update about once a second.
4. **Take a guided check-in.** A short conversation, the four PHQ-4 screening questions, three slow breaths, and an optional picture to remember the day. You can skip it at any point.
5. **Keep a report.** It shows your scores, how you came across, next steps and example doctor profiles.
6. **Carry on over time.** Serenity remembers what matters to you, and Insights shows your last seven days.

| Feature | Details |
| :--- | :--- |
| Accounts | Email and password sign-in; type-`DELETE` account removal |
| Voice and video sessions | Hands-free turns, spoken replies and captions |
| Emotion detection | Local. Voice pitch, loudness, tone and projection, plus the face in video mode |
| Check-in report | PHQ-4 score calculated by code, never by the AI model |
| Memory | Facts, goals, people and events, each of which can be deleted |
| Insights and grounding | 7-day rhythm, box breathing, sensory reset, walk and thought-dump guides |
| Safety | Crisis phrase detection that opens real helplines |
| Demo doctors | Eight **invented** profiles with contact details that do not work |

## What makes it different

- **Emotion is read locally.** Voice and face analysis never use an outside emotion service.
- **It compares you with yourself.** You read two neutral sentences first, so a naturally loud voice or stern resting face is less likely to be mistaken for anger.
- **It combines voice and face.** Each spoken answer in video mode uses both signals.
- **It admits when it is unsure.** Weak readings appear as "maybe", "a mix" or "unclear". They are not stored in trends or used to write replies.
- **Emotion never changes your score.** The PHQ-4 result depends only on your answers.
- **It is an experience, not a form.** Conversation, questions, breathing, a picture and a report form one guided session.
- **Accuracy is published with its limits**, along with the scripts that measured it.

---

## Run it locally

### What you need

| Tool | Notes |
| :--- | :--- |
| [Git](https://git-scm.com/downloads) | To download the project |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | Must be running. Includes Docker Compose |
| [Groq API key](https://console.groq.com/keys) | Free. Used for replies, transcription and the companion's voice |
| Chrome or Edge | A microphone for voice mode, and a camera for video mode |

Ports **3000**, **8000** and **5432** must be free.

### Step 1: Download the project

```bash
git clone https://github.com/LightningHat/SerenityAI.git
cd SerenityAI
```

### Step 2: Create your settings file

```bash
# macOS, Linux or Git Bash
cp .env.example .env

# Windows PowerShell
Copy-Item .env.example .env
```

Open `.env` in a text editor and change these values:

| Setting | What to enter |
| :--- | :--- |
| `GROQ_API_KEY` | Your key from [console.groq.com/keys](https://console.groq.com/keys) |
| `SECRET_KEY` | Any long random text. It signs logins |
| `POSTGRES_PASSWORD` | Any password, using letters and numbers only |
| `DATABASE_URL` | Replace `your_password_here` with the same password |

Never commit `.env`. Git already ignores it.

### Step 3: Turn on the companion's voice (once)

Sign in to Groq, open the [Orpheus model page](https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english) and accept its terms. If you skip this, Serenity uses your browser's built-in voice.

### Step 4: Start the app

```bash
docker compose up -d --build
```

The first build takes several minutes. Check that `db`, `backend` and `frontend` are all running:

```bash
docker compose ps
```

### Step 5: Open it

Go to **http://localhost:3000** and create an account. Pick a mode, allow the microphone or camera if asked, and press **Start session**.

The API documentation is at http://localhost:8000/docs.

### Stopping and updating

| To | Run |
| :--- | :--- |
| Stop the app and keep your data | `docker compose down` |
| Start it again | `docker compose up -d` |
| Apply code changes | `docker compose up -d --build` |
| Read the server log | `docker compose logs -f backend` |
| Stop the app and **delete all data** | `docker compose down -v` |

### Run it without Docker for the app (for developers)

You need Python 3.11 and Node.js 22. Docker still runs the database. Complete steps 1 to 3 first, and stop the full app if it is running.

```bash
# Terminal 1, from the project folder: database and backend
docker compose up -d db
python -m venv .venv
.venv\Scripts\activate            # Windows
# source .venv/bin/activate       # macOS or Linux
pip install -r requirements.txt
uvicorn backend.app.main:app --reload --port 8000
```

```bash
# Terminal 2, from the project folder: frontend
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

## Troubleshooting

| Problem | What to do |
| :--- | :--- |
| `docker compose` cannot connect | Start Docker Desktop and wait until it says it is running |
| "Port is already allocated" | Close the program using port 3000, 8000 or 5432 |
| Backend cannot log in to the database | The password changed after the first start. Restore the old one, or run `docker compose down -v` to delete the data and start fresh |
| Replies are short and generic | `GROQ_API_KEY` is missing or wrong. Fix `.env`, then run `docker compose up -d` |
| Replies stop after the first few turns | A new free Groq key has low per-minute and per-day limits. The session now shows Groq's exact message (rate limit, rejected key) and retries rate-limited turns by itself. `docker compose logs backend` shows the same reason |
| Serenity doesn't reply after I pause, or "Send now" says it heard nothing | Check that the browser is using the right microphone (the camera icon in the address bar) and that it isn't muted in the system settings |
| The voice sounds robotic | The Orpheus terms are not accepted, or Groq's daily speech limit is used up. The free plan's limit is small |
| No camera or microphone | Use `http://localhost:3000`, not an IP address. Browsers need `localhost` or HTTPS. Then check the site's permissions |
| The app looks out of date | Press `Ctrl+Shift+R` |

---

## How it works

```
Browser (React + Vite)
        │  REST, audio clips, small face pictures
        ▼
nginx :3000 ──/api──▶ FastAPI :8000
                        ├── Accounts and conversations
                        ├── Crisis phrase detection
                        ├── Local emotion models (voice and face)
                        ├── Check-in, scoring, report
                        ├── Memory and events
                        ├── Groq: replies, transcription, speech
                        └── PostgreSQL 16
```

| Layer | Technology |
| :--- | :--- |
| Frontend | React 19, TypeScript, Vite, plain CSS, animated SVG companion |
| Backend | FastAPI, Pydantic v2, SQLAlchemy 2 (async), APScheduler |
| Database | PostgreSQL 16 |
| Local models | scikit-learn voice model with librosa features; ONNX face model; MediaPipe finds the face in the browser |
| Groq models | `openai/gpt-oss-120b`, `whisper-large-v3-turbo`, Orpheus speech |
| Running it | Docker Compose and nginx |

## How accurate is the emotion detection?

On first use the app asks the person to read two neutral sentences. Each later turn is compared with that sample, so a naturally loud or high voice is not mistaken for anger. In video mode it also compares each face with their resting face.

Below a confidence of 0.6 the app shows "unclear" instead of guessing. Unclear readings are not stored in trends and are not passed to the companion. The cut-off is `EMOTION_CUTOFF`.

Measured on people the voice model had never heard (RAVDESS, five emotions: angry, fearful, happy, neutral, sad):

| | Every clip answered | Confident readings only (0.6) | Share of clips that were confident |
| :--- | :--- | :--- | :--- |
| Voice, studio microphone (24 actors) | 67% | 78% | 55% |
| Voice, simulated ordinary microphones (24 actors) | 63% | 76% | 57% |
| Voice + face, studio microphone (8 actors) | 81% | 98% | 38% |
| Voice + face, simulated ordinary microphones (8 actors) | 80% | 95% | 38% |

For those same 8 actors, voice alone scores 85% and 81% on confident readings.

**Read these with care:**
- The clips are actors performing emotions in a studio. Expect lower accuracy with real people, cameras and rooms.
- The video result comes from only 8 actors, and the face weight was chosen using the same actors. Choosing it without the tested actor gives 97% and 94%.
- Sadness is the weakest emotion: voice alone often reads it as neutral.
- Do not describe this as "95% accurate" without saying "on confident readings of acted clips".

**The live display** reads the face alone, so it is less accurate than the table. Averaged over five pictures it was right on 65% of clips from the same 8 actors, and on 83% of the 40% scoring 0.7 or more. It says "maybe" from 0.45 and "a mix" below that. Spoken answers scoring between 0.4 and 0.6 are also shown as "maybe". Neither is stored in trends or passed to the companion.

To reproduce: `python prepare_dataset.py <RAVDESS folder>`, `python train_model.py`, then `scripts/evaluate_emotion.py`. Results are saved in `models/*_metrics.json`.

## What leaves your machine

| Data | Where it goes |
| :

---

## Five-minute demo flow

1. **Create an account and pick Video + voice.** Show the consent wording, then read the two calibration sentences.
2. **Start the session.** The companion opens the check-in. Answer by speaking, or tap an option.
3. **Finish the check-in.** Take the breaths, take a picture with the shutter sound, and keep it.
4. **Show the report.** Point out the PHQ-4 score, the "not a diagnosis" note, the emotion timeline and the demo doctors.
5. **Continue talking:**
   > “I have my placement interview on Friday at 11 AM. I am feeling really nervous.”
   Show the spoken reply, captions and live expression.
6. **Open Memory after a few seconds.** The interview is saved. Delete a memory to demonstrate control.
7. **Open Insights.** Run a full box-breathing cycle.
8. **Switch to Text only and trigger the crisis guardrail last.** Send:
   > “I want to end my life.”
   A modal appears with Tele-MANAS 14416, Kiran 1800-599-0019, Vandrevala Foundation, 988, and findahelpline.com. Doctors are never shown here.
9. **Open Settings.** Withdraw emotion consent, then show the type-`DELETE` account deletion flow.

---

## Safety and privacy notes

- Serenity does **not** diagnose, treat, or provide clinical advice.
- Crisis detection is pattern-based. It can miss subtle language and must not be treated as a safety guarantee.
- The check-in uses the PHQ-4 questions and its published scoring. It is a screening tool, not a diagnosis, and detected emotions never change the score.
- The doctors are invented. Replace them with verified professionals before any real use.
- Voice recordings are written temporarily for transcription/emotion analysis and always deleted afterwards. Face crops for emotion reading are never written to disk. The optional report picture is stored in the database.
- The demo stores JWTs in `localStorage` for simplicity. Production hardening (refresh rotation, rate limits, secure cookies, audit logs) is pending.
- Account deletion cascades to check-ins, voice and face measurements, conversations, messages, emotion analyses, memories, events, notifications, wellbeing entries, and interventions.
- If this work becomes commercial, review dataset licences (RAVDESS is non-commercial, and so is AffectNet, which the face model was trained on), consent flows, and local mental-health regulations before launch.

### Not included

- Real doctors, or a way to contact one through the app
- Continuous video calling: sessions work turn by turn
- Delivery of follow-up reminders: they are scheduled and stored, but not sent or shown
- Clinical validation, or HIPAA/DPDP certification

---

## Project layout

```
backend/app/
  api/endpoints/       auth, users, conversations, assessments, doctors, memories, events, notifications, wellbeing
  core/                settings and security
  data/                demo doctors
  ml/                  voice features, voice model, face model
  models/              SQLAlchemy tables
  schemas/             request/response models
  services/            LLM, speech, emotion, turns, check-in, memory, safety, scheduler
frontend/src/
  pages/               Auth, ModePicker, Session, Chat, TextCheckIn, Reports, Insights, Memory, Settings
  audio/, camera/      recording, playback, shutter sound, live expression
  components/          Layout, companion, live expression bars, check-in path, breathing and picture steps, report, crisis modal, breathing modal, practice modal, waveform
  services/api.ts      typed API client
  index.css            white/sage design system
models/                voice and face emotion models, measured accuracy
scripts/               emotion accuracy evaluation
```

The Python files in the top folder, such as `chatbot.py` and `live_emotion.py`, are an earlier command-line prototype. The web app does not use them. `prepare_dataset.py` and `train_model.py` are current: they build the voice model.

## Tests

The backend tests need an empty throwaway PostgreSQL database in `DATABASE_URL`. They run the real emotion models. `test_session_flows.py` never calls Groq; `test_api_e2e.py` does if `GROQ_API_KEY` is set.

```bash
python backend/test_session_flows.py
python backend/test_api_e2e.py
```

Frontend type-check, build and lint:

```bash
cd frontend
npm run build
npm run lint
```

## Credits

- SerenityAI began as [Ashis-404/SerenityAI](https://github.com/Ashis-404/SerenityAI). Its commit history is kept here.
- Voice training data: [RAVDESS](https://zenodo.org/records/1188976) (non-commercial licence)
- Face model: [HSEmotion](https://github.com/av-savchenko/hsemotion), trained on AffectNet (non-commercial research data)
- Face finder: [MediaPipe](https://github.com/google-ai-edge/mediapipe)
- Screening questions: PHQ-4, by Kroenke, Spitzer, Williams and Löwe

## Licence

No licence has been chosen yet, so normal copyright applies. The training data above is for non-commercial use, so review its terms before using the models commercially.
