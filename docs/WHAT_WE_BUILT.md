# What we built: Workout App

A personal trainer you use from your phone. It gets to know you (body, goals, injuries, schedule, diet),
recommends training and nutrition, keeps your workout log and watches your exercise form through the camera.
The AI runs on hardware you own, not a paid cloud service.

This document describes the whole system: what it does, how the parts fit together, the decisions behind
them, how to run and deploy it, what is tested, and what's still missing.

---

## 1. Features at a glance

| Feature | What you get | Where it runs |
|---|---|---|
| **Accounts** | Username and password per person; everyone's data is separate | PC server |
| **Profile** | Age, sex, height, weight, activity, goal, experience, schedule, equipment, injuries, diet preferences, notes | PC (copy on phone) |
| **Nutrition targets** | BMR, maintenance calories, target calories, protein, carbs, fat, water | PC (formula, not AI) |
| **One-flow design** | No tabs: Today (coach feed + today's session) → live session (logging + camera) → feedback; plan & food in a pull-up sheet | Phone |
| **Coach chat** | Streaming chat on the Today screen, with tap-to-ask suggestions and voice input | PC model (Ollama), phone model as backup |
| **Quick log** | Type “squat 3x8 60kg” in the coach bar and it's logged as a workout, no AI needed | Phone |
| **Plans** | Weekly training plan and daily nutrition plan, regenerated on demand | PC model, phone model as backup |
| **Workout log** | Live session: tick off sets, weight carried forward and last-time weight shown, effort (RPE), notes; draft survives a reload | PC (offline queue on phone) |
| **Form check** | Rep counting, per-rep score 0-100, live on-screen and spoken cues, session summary plus AI feedback | Phone browser (MediaPipe Pose) |
| **Offline mode** | Shows saved data, queues new items, uses the backup coach, syncs automatically | Phone |
| **Installable** | "Add to Home Screen" opens full-screen like an app | Phone |
| **Phone-only mode** | Use everything without a PC: data on the phone, coach via a cloud AI key | Phone + cloud AI provider |

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph Phone["📱 Phone browser (app served by GitHub Pages)"]
    UI["React app<br/>pages + offline store"]
    Pose["MediaPipe Pose<br/>(form check)"]
    WebLLM["Backup coach<br/>Llama 3.2 1B via WebLLM/WebGPU"]
  end
  subgraph GH["GitHub (free)"]
    Pages["GitHub Pages<br/>app + pose models + backup model files"]
    Actions["GitHub Actions<br/>test → build → deploy"]
  end
  subgraph PC["💻 Your PC"]
    Tunnel["cloudflared<br/>(free quick tunnel)"]
    API["FastAPI server<br/>accounts, data, prompts"]
    DB[("SQLite<br/>trainer.db")]
    Ollama["Ollama<br/>e.g. llama3.1:8b"]
  end
  Actions --> Pages
  Pages -- "loads app & model files" --> UI
  UI -- "HTTPS + bearer token" --> Tunnel --> API
  API --> DB
  API -- "streaming chat" --> Ollama
  UI --> Pose
  UI -. "PC offline" .-> WebLLM
```

**Why this shape?**

- **GitHub Pages can only host static files.** It can't run Python, a database or an AI model, so the
  "brain" lives on your PC and the phone talks to it.
- **The phone needs HTTPS to reach the PC.** Pages is served over HTTPS, and browsers block calls from an
  HTTPS page to a plain `http://192.168.x.x` address. A Cloudflare quick tunnel gives the PC a free public
  HTTPS address, with no router setup and no account.
- **The camera stays on the phone.** Pose detection runs in the browser, so video is never uploaded and
  feedback is instant. Only the numbers (reps, scores, issues) are sent to the PC.
- **There's a backup brain on the phone.** When the PC is off, a small model downloaded from the
  Pages site runs on the phone's GPU. It's weaker than the PC model, but the app keeps working.

### Request flow: asking the coach

```mermaid
sequenceDiagram
  participant P as Phone app
  participant S as PC server
  participant O as Ollama (PC)
  participant L as Backup model (phone)
  P->>S: POST /api/chat (bearer token)
  alt PC reachable and model running
    S->>S: build context (profile, targets, workouts, form checks, plans)
    S->>O: stream chat
    O-->>S: tokens
    S-->>P: streamed reply (saved in DB)
  else PC unreachable, or Ollama not running
    P->>L: same question + cached compact context + things logged offline
    L-->>P: streamed reply
    P->>P: queue messages in outbox → sync later
  end
```

---

## 3. The backend (PC server): `backend/`

**Stack:** Python 3.11+, FastAPI, SQLModel on SQLite, httpx for model calls. No other services.

| File | Responsibility |
|---|---|
| `app/main.py` | App setup, CORS, router registration, `/api/health` |
| `app/config.py` | Settings from environment variables / `.env` |
| `app/models.py` | Database tables and request/response schemas |
| `app/auth.py` | Accounts: scrypt password hashing, bearer tokens, sign-up rules, brute-force limit |
| `app/nutrition.py` | BMR/TDEE/macro calculations |
| `app/coach.py` | Builds what the coach knows about you, plus prompt templates |
| `app/llm.py` | Streaming client for Ollama or any OpenAI-compatible server |
| `app/streaming.py` | Streams a reply to the phone and saves it when complete |
| `app/routers/*.py` | Profile, workouts, form sessions, chat & plans, offline kit & sync |
| `serve.py` | One command: start API + tunnel, print phone link and QR code |

### 3.1 Data model

```mermaid
erDiagram
  USER ||--|| PROFILE : has
  USER ||--o{ AUTHTOKEN : "logged in with"
  USER ||--o{ WORKOUT : logs
  USER ||--o{ FORMSESSION : records
  USER ||--o{ CHATMESSAGE : "chats"
  USER ||--o{ PLAN : "gets"
  USER { int id string username string password_hash }
  AUTHTOKEN { string token_hash int user_id datetime created_at }
  PROFILE { int user_id int age string sex float height_cm float weight_kg string goal string injuries }
  WORKOUT { int user_id datetime performed_at string title json exercises int rpe string client_id }
  FORMSESSION { int user_id string exercise int reps float avg_score json issues json rep_details string ai_feedback string client_id }
  CHATMESSAGE { int user_id string role string content string client_id }
  PLAN { int user_id string kind string content string client_id }
```

`client_id` is set on rows created offline on a phone. It makes uploads idempotent: if a sync request is
retried, already-imported items are skipped instead of duplicated.

### 3.2 API reference

All endpoints except `/api/health` and `/api/auth/{config,signup,login}` need `Authorization: Bearer <token>`.

| Method & path | Purpose |
|---|---|
| `GET /api/health` | Is the server up, is the model reachable and pulled (no private details) |
| `GET /api/auth/config` | Is sign-up open, is a code required |
| `POST /api/auth/signup` | `{username, password, signup_code}` → `{token, user}`; creates profile |
| `POST /api/auth/login` | `{username, password}` → `{token, user}` |
| `GET /api/auth/me` · `POST /api/auth/logout` | Current user · revoke this token |
| `GET/PUT /api/profile` · `GET /api/profile/targets` | Profile · calculated nutrition targets |
| `GET/POST /api/workouts` · `DELETE /api/workouts/{id}` | Workout log |
| `GET/POST /api/form-sessions` | Form-check results |
| `POST /api/form-sessions/{id}/feedback` | Stream coach feedback on a session (saved) |
| `PUT /api/form-sessions/{id}/feedback` | Store feedback written by the phone's backup coach |
| `GET/DELETE /api/chat/history` · `POST /api/chat` | Chat history · streamed reply |
| `GET /api/plans/{workout\|diet}` · `POST /api/plans/{kind}` | Latest plan · generate (streamed, saved) |
| `GET /api/coach/offline-kit` | Compact system prompt and plan prompts for the phone's backup coach |
| `POST /api/sync` | Upload items created offline (workouts, form sessions, chat, plans), idempotent |

Streaming replies are sent as `text/event-stream` (so Cloudflare doesn't buffer them) containing plain
text. If the model fails mid-reply, the stream ends with `[[coach-error]] <message>` and nothing is saved.

### 3.3 Accounts and security

- **Passwords**: hashed with scrypt (N=2¹⁴, r=8, p=1) and a random salt; stored as `scrypt$salt$hash`.
- **Tokens**: 32 random bytes; only the SHA-256 of a token is stored, so a copied database can't be used
  to log in. Tokens expire after `TOKEN_TTL_DAYS` (90 by default); logout deletes the token.
- **Sign-up rules**: without `SIGNUP_CODE`, only the very first account (the PC owner's) can be created.
  With a code, anyone who knows it can sign up. This matters because the tunnel address is public.
- **Brute force**: 5 failed logins per username and IP within 15 minutes returns HTTP 429.
- **Isolation**: every query filters by the logged-in user; other users' items return 404.
- **CORS** allows any origin. This is safe because auth uses a bearer token the browser never sends
  automatically (no cookies), and it lets the Pages site and local development both work.
- **Camera video never leaves the phone.**

### 3.4 What the coach knows (context building)

`app/coach.py` assembles a system prompt for every request:

1. **Persona and rules**: a concrete, encouraging trainer; progressive overload; respect injuries; refer to
   a professional for pain or medical issues; use the provided calorie targets and never recalculate.
2. **Profile**: all profile fields.
3. **Calculated targets**: BMR, maintenance, target calories and macros (from `nutrition.py`).
4. **Last 10 workouts**: exercises with sets, reps and weights, RPE and notes.
5. **Last 5 form checks**: reps, score and issue counts.
6. **Current plans**: excerpts of the latest training and nutrition plans.

The phone's backup coach gets a **compact** version from `/api/coach/offline-kit` (shorter persona, last 4
workouts, last 3 form checks, short plan excerpts), because small models have a 4,096-token window. On the
phone, anything logged since the last sync is appended to it.

### 3.5 Nutrition maths (`app/nutrition.py`)

- **BMR (Mifflin-St Jeor):** `10·kg + 6.25·cm − 5·age + s`, with s = +5 (male), −161 (female), −78 (other).
- **Maintenance (TDEE):** BMR × activity factor (1.2, 1.375, 1.55, 1.725 or 1.9).
- **Target:** maintenance × 0.80 (lose fat), × 1.10 (build muscle), × 1.0 (otherwise), never below
  1,500 (male), 1,200 (female) or 1,350 (other) kcal.
- **Protein:** 2.0 g/kg (fat loss), 1.8 (muscle gain), 1.6 (other). **Fat:** 25% of calories.
  **Carbs:** the remainder. **Water:** 35 ml/kg.

These are done in code on purpose: language models are unreliable at arithmetic.

### 3.6 Local model options

`LLM_PROVIDER=ollama` (default) uses Ollama's `/api/chat`. `LLM_PROVIDER=openai` uses any
OpenAI-compatible server (llama.cpp `llama-server`, LM Studio, vLLM) via `/v1/chat/completions`. Suggested
sizes: 3-4B for 8 GB RAM, 7-9B for 16 GB RAM or 8 GB VRAM, 14-32B for 24 GB+ VRAM or Apple Silicon 32 GB+.

### 3.7 `serve.py`

1. Loads `backend/.env`.
2. Starts uvicorn on `127.0.0.1:8000` and waits for `/api/health`.
3. Reports whether the model is reachable and pulled, and whether sign-up is limited.
4. Starts `cloudflared tunnel --url http://127.0.0.1:8000`, reads the `https://….trycloudflare.com` address.
5. Works out the Pages URL from the git remote (`https://<owner>.github.io/<repo>/`, or `APP_URL`) and prints
   `…/?server=<tunnel>` plus a terminal QR code.
6. Ctrl+C stops both processes. Works on Windows, macOS and Linux.

---

## 4. The phone app (frontend): `frontend/`

**Stack:** React 19, TypeScript, Vite. `react-markdown` for coach replies, `@mediapipe/tasks-vision` for
pose detection, `@mlc-ai/web-llm` for the backup model. Hash-based routing (`#today`, `#session`, …), which suits GitHub
Pages. Look: dark background, lime accent, Space Grotesk headings, Inter body text; designed first as a
clickable mock-up on a Claude design canvas.

| Path | Responsibility |
|---|---|
| `src/App.tsx` | Connect → login → app shell; routes between screens (old `#coach`-style links still work) |
| `src/pages/Connect.tsx` | Enter or receive the server address (`?server=` link), or start phone-only |
| `src/pages/AuthScreen.tsx` | Log in / create account |
| `src/pages/Today.tsx` | Home: today's session from your plan, weekly ring, targets, form score, coach feed with suggestions, quick log, voice input, camera button |
| `src/pages/Session.tsx` | Live workout: exercises and sets to tick off, camera form check in place, feedback card, finish with effort and notes |
| `src/pages/Week.tsx` | Pull-up sheet: week strip and each day's session, food targets, full plan, (re)generate |
| `src/pages/History.tsx` | Workouts and form checks by day, with delete and saved feedback |
| `src/components/FormCamera.tsx` | Camera, pose overlay, rep counter, live and spoken cues |
| `src/components/FormResult.tsx` | Score, a bar per rep (tap for detail), coach feedback, follow-up questions, retry |
| `src/pages/Profile.tsx` | Profile form and targets |
| `src/pages/Settings.tsx` | Account, server and sync status, AI provider, backup coach download and diagnostics, install tips |
| `src/lib/status.ts` | Which coach answers right now (status pill and notices) |
| `src/lib/quickLog.ts` | Understands typed logs like “bench 4 x 6 @ 70 kg”, “plank 3x45s”, lbs |
| `src/lib/todayPlan.ts` | Finds today's section (weekday or “Day N”) and its exercises in the plan text |
| `src/lib/http.ts` | Server address, auth token, connection state, requests, streaming |
| `src/lib/store.ts` | Per-user copy of data on the phone + outbox of unsynced items |
| `src/lib/data.ts` | Everything pages call: PC first, phone fallback, sync |
| `src/lib/localLLM.ts`, `llmWorker.ts` | Backup coach: availability, download, load (in a Web Worker), stream |
| `src/lib/prompts.ts` | Form-feedback prompt and the offline-activity summary for the backup coach |
| `src/pose/*` | Geometry, body-side selection, exercise rules, rep counter, model loader |

### 4.1 Offline mode and sync

```mermaid
stateDiagram-v2
  [*] --> Online
  Online --> Offline: request fails / tunnel returns 502·530
  Offline --> Online: background check every 20 s, or "Sync now"
  state Online {
    [*] --> ServerData
    ServerData: reads from PC, phone copy refreshed
  }
  state Offline {
    [*] --> PhoneData
    PhoneData: reads phone copy + outbox
    PhoneData --> Outbox: new workout / form check / chat / plan
  }
  Online --> Synced: POST /api/sync (outbox), refresh offline kit
```

- **Reads** go to the PC; each successful response is stored on the phone (localStorage, per user).
  When the PC is unreachable, the stored copy is shown with unsynced items merged in.
- **Writes** while offline go to an **outbox**, each with a random `client_id`.
- **Sync** runs at start-up, every 20 seconds while there's something to send or the PC is offline, when
  the phone regains internet, and on **Sync now**. It uploads the outbox in one request, then clears it.
- **Needs the PC**: editing the profile, deleting synced workouts and clearing the chat show a clear
  message offline.
- The header shows **PC coach**, **PC: no model**, **PC offline** or **📱 Backup coach**, plus the number
  of items waiting to sync.

### 4.2 Backup coach (on-phone model)

- **Model:** `Llama-3.2-1B-Instruct-q4f16_1-MLC` (4-bit, about 0.7 GB, 4,096-token context), chosen to
  fit GitHub Pages' 1 GB site limit with room to spare. Change it by re-running the *Store backup coach model* workflow with another model id.
- **Stored in this repository:** the model files (22 weight files, 695 MB, plus tokenizer, config and the
  WebGPU runtime) are committed to a separate branch, **`backup-model`**, by the *Store backup coach model*
  workflow (`.github/workflows/store-model.yml`). Every deploy copies them from that branch into the site,
  so the phone downloads them from GitHub Pages and nothing depends on Hugging Face after that first run.
  - A separate branch keeps `main` small, so cloning the code stays fast.
  - GitHub rejects files over 100 MB, and one weight file is bigger, so files over 90 MB are stored as
    numbered pieces (`params_shard_0.bin.part-00`, `-01`, ...) with a SHA-256 checksum. Each deploy joins
    them back and checks the checksum before publishing. Git LFS isn't used because GitHub Pages
    doesn't serve LFS files.
  - The branch is replaced on each run (a single commit), so changing the model doesn't pile up old copies.
  - If the branch doesn't exist, the deploy falls back to downloading from Hugging Face.
- **Download:** once, from **Settings**, stored in the browser's cache storage. Runs in a Web Worker on
  the GPU via WebGPU (Chrome on Android; Safari on iOS 26+).
- **When it's used:** when the PC can't be reached, or the PC is up but its model isn't running. Replies
  are marked "📱 Backup coach". Chat messages and plans it writes are queued and synced to the PC.
- **Limits:** a 1B model is fine for short answers and form feedback, but weaker for detailed weekly plans.
  The PC model is much better.

### 4.3 Form check (computer vision)

1. **Camera**: front or back camera at up to 1280×720; the screen is kept awake during a set; front
   camera is mirrored.
2. **Pose**: MediaPipe Pose Landmarker (Lite = fast, Full = more accurate) finds 33 body landmarks per
   frame, on the GPU if available. Model files are served from the site (`/mediapipe/`), with a CDN as
   fallback.
3. **Body side**: picks the side facing the camera (higher landmark visibility) and warns if the joints
   needed aren't visible enough.
4. **Joint angle**: landmarks are converted to pixel space (so angles aren't skewed by the aspect ratio) and
   the driving angle is computed, then smoothed (exponential moving average).
5. **Rep counter** (state machine): *waiting* → *ready* (angle above the start threshold) → *moving*
   (15° below it) → back above the start threshold = one rep. Movements that never get past the "attempt"
   threshold are ignored.
6. **Form rules** are checked every frame during a rep; a cue counts only if it appears in at least 3
   frames (filters jitter). Not reaching target depth adds the depth cue. **Score** = 100 − 30 per issue.
7. **Feedback**: live cue and last-rep score on screen; spoken rep count and first issue. When you tap
   **Done**, the pose model is closed (on a phone it and the on-phone coach can't share GPU memory), the
   summary is saved, the reps fill the current set of the workout, and the coach writes short feedback.

| Exercise | Driving angle | Start / target / attempt | Form rules |
|---|---|---|---|
| Squat | knee (hip-knee-ankle) | >160° / <100° / <140° | torso lean >50° near the bottom → "Keep your chest up" |
| Push-up | elbow (shoulder-elbow-wrist) | >155° / <95° / <135° | shoulder-hip-ankle <160° → hips sagging or too high |
| Bicep curl | elbow | >150° / <55° / <110° | upper arm >30° from vertical → elbow drifting; torso >15° → swinging |

Adding an exercise means adding one entry to `src/pose/exercises.ts`.

### 4.4 Mobile details

No tab bar: everything starts from Today, with History and Profile in its header and Settings behind the
status pill or Profile. The coach bar is pinned to the bottom. 44 px touch targets; safe-area padding
for notched phones; 16 px inputs (stops iOS zooming); numeric keypads for numbers; web app manifest and
icons for **Add to Home Screen**; the camera page and the AI library are loaded only when needed.

### 4.5 Phone-only mode (no PC)

Chosen on the first screen (**Start without a PC**). Two ways to run an AI coach without a PC exist:
on the phone (the backup model, a 0.7 GB download) or in someone's cloud. GitHub can store a model but
can't run one. This mode uses the cloud, with no download, at the cost of sending coach requests to that
provider.

- **Same app, different "server":** `src/lib/localServer.ts` answers the same `/api/...` requests as the
  PC, from data stored on the phone (`localStorage` key `wa.local.db`). `http.ts` routes requests there
  when the mode is on, so the pages are identical in both modes.
- **Coach:** `src/lib/cloudLLM.ts` calls any OpenAI-compatible API directly from the phone, streaming the
  reply. Presets: **Groq** (`llama-3.3-70b-versatile`), **Google Gemini** (`gemini-2.5-flash`) and
  **OpenRouter** (`meta-llama/llama-3.3-70b-instruct:free`), plus "Other" for any compatible service.
  Model names change over time and can be edited. **Test & save** sends a 5-token request to check the key.
  Clear messages for a wrong key (401/403), unknown model (404) and free-limit reached (429).
- **Context and maths on the phone:** `coachContext.ts` and `nutrition.ts` are TypeScript copies of
  `backend/app/coach.py` and `nutrition.py` (the full, not compact, context, since cloud models have large
  windows). A test checks the calorie numbers match the backend's. **Keep the copies in step** when
  changing either.
- **Privacy:** the API key and all data stay on the phone; each coach request sends the system prompt
  (profile, targets, recent workouts, form checks, plan excerpts) and the conversation to the chosen
  provider. Clearing the browser's site data deletes phone-only data.
- **Backup model:** if downloaded, it's still used when the cloud provider can't be reached.
- **Moving to a PC later:** Settings → paste the PC address (or open its QR link) → log in → **Upload to my
  PC** sends the phone's workouts, form checks, chat, plans and profile through `/api/sync` (safe to
  retry). The phone keeps a copy under `wa.local.db.uploaded`.

---

## 5. Deployment (GitHub, free)

`.github/workflows/deploy.yml` runs on every push to `main`:

1. **test**: backend `pytest`; frontend typecheck and `vitest`.
2. **build**: `npm ci`, download the pose models, copy the backup coach model from the `backup-model`
   branch (or download it from Hugging Face if that branch is missing), `vite build` with base path
   `/<repo>/`, and fail if the site is over 1 GB.

A second workflow, **Store backup coach model** (run by hand from the Actions tab), downloads the model,
commits it to the `backup-model` branch and starts a fresh deploy. Run it once, and again only to change
the model (enter any WebLLM model id under ~950 MB).
3. **deploy**: publish to GitHub Pages at `https://<owner>.github.io/<repo>/`.

**One-time setup:** the repository must be public (free plan), and **Settings → Pages → Source** must be
**GitHub Actions**.

---

## 6. Configuration reference (`backend/.env`)

| Variable | Default | Meaning |
|---|---|---|
| `LLM_PROVIDER` | `ollama` | `ollama` or `openai` (OpenAI-compatible server) |
| `LLM_BASE_URL` | `http://localhost:11434` | Model server address |
| `LLM_MODEL` | `llama3.1:8b` | Model name |
| `LLM_TEMPERATURE` | `0.6` | Sampling temperature |
| `LLM_TIMEOUT_S` | `300` | Max seconds per reply |
| `DATABASE_URL` | `sqlite:///./trainer.db` | Database location |
| `SIGNUP_CODE` | empty | Code required to create accounts; empty = first account only |
| `TOKEN_TTL_DAYS` | `90` | How long a login lasts |
| `APP_URL` | from git remote | Pages URL used in the printed phone link |

Backup model: chosen when running the *Store backup coach model* workflow (input `model`).
`WEB_LLM_MODEL` in `deploy.yml` is only used by the Hugging Face fallback.

---

## 7. Testing

| Suite | Count | Covers |
|---|---|---|
| `backend/tests/test_api.py` | 7 | Profile and targets, workouts, streamed chat with context, LLM errors, plans, form feedback, health |
| `backend/tests/test_auth.py` | 6 | Login required, first-user sign-up then closed, sign-up codes, validation, login, logout, rate limit, data isolation between users |
| `backend/tests/test_sync.py` | 4 | Offline kit, idempotent sync, phone feedback |
| `backend/tests/test_llm.py` | 3 | Ollama and OpenAI streaming formats, friendly error when the server is down |
| `backend/tests/test_nutrition.py` | 2 | Mifflin-St Jeor maths, calorie floor |
| `frontend/src/pose/pose.test.ts` | 8 | Angles, body side, rep counting, shallow reps, issue persistence |
| `frontend/src/lib/data.test.ts` | 5 | PC vs phone coach fallback, offline context, outbox, sync |
| `frontend/src/lib/helpers.test.ts` | 5 | Quick-log parsing (kg, lbs, seconds, questions left alone); finding today's session in plans with different heading styles |
| `frontend/src/lib/errorText.test.ts` | 1 | Errors from the on-phone coach always have readable text |
| `frontend/src/lib/standalone.test.ts` | 8 | Phone-only mode: calorie maths match backend, data on phone, cloud streaming with context, plans and form feedback, provider error messages, upload hand-off |

**Checked by hand in a real browser (phone emulation)**: open the `?server=` link → sign up → profile →
log a workout → chat (with a stand-in model server) → stop the PC → saved data still shown → log a workout
offline → clear message when no backup coach → restart the PC → automatic sync → camera form check
starts → log out and in. Phone-only mode end to end (with a stand-in for the Groq API): start without a
PC → wrong key rejected, good key saved → profile and workout → coach answers with them in its context →
plan → data survives reload → camera → switch to a PC, sign up, upload: the workout and profile arrive on
the PC. Also: `serve.py` with a stand-in tunnel, and the model download script against a
stand-in model server.

**Not yet tested for real** (not possible in the build environment):

- A real Ollama model's answers.
- The backup model running on an actual phone (needs WebGPU hardware and the files from Hugging Face).
- A real person exercising in front of the camera; the angle thresholds are first guesses to tune.
- A live Cloudflare tunnel to a phone.
- Real cloud AI providers (their APIs were stood in for): the preset model names and browser access
  should be confirmed with a real key.

---

## 8. Known limitations

- Phone-only data lives in one browser on one phone, with no backup until it's uploaded to a PC.
- The PC must be on for the private, local-model setup; the tunnel address changes on each `serve.py` restart (scan the new
  QR code). A *named* Cloudflare tunnel (needs a free Cloudflare account and a domain) gives a fixed address.
- Profile edits need the PC.
- Single-angle, side-view pose analysis: it can't see knees caving in or side-to-side imbalances.
- The backup model is small; expect simpler answers.
- If the same item is edited on two phones while both are offline, there's no conflict merging; new items
  from both are kept.
- Databases from the very first version (before accounts) aren't compatible: delete `backend/trainer.db`.

## 9. Ideas for next steps

More exercises (lunge, shoulder press, deadlift, plank hold); a front-view mode for knee tracking; progress
charts (weight, estimated 1RM, form scores); a workout timer that follows the plan; meal logging with photo
estimates; a fixed tunnel address; push reminders on training days.

## 10. How we got here

1. **v1:** a FastAPI + React app on one PC: coach chat with Ollama, plans, workout log, webcam form check.
2. **Phone first:** the app moved to GitHub Pages and became mobile-friendly and installable, with the PC
   reachable through a Cloudflare Tunnel. Accounts were added so each person has their own data.
3. **PC + phone backup:** a small model served from GitHub runs on the phone when the PC is off, with an
   offline store and automatic sync, so the app keeps working away from home.
4. **Model stored in GitHub:** the backup model's files are kept in this repository (`backup-model`
   branch) instead of being fetched from Hugging Face on every deploy.
5. **Phone-only mode:** use the app without any PC, with the coach running on a cloud AI provider using
   your own free API key.
6. **Backup coach on iPhone:** stored in IndexedDB (Safari lost the 125 MB file in its Cache API),
   self-repair of damaged downloads, readable errors and a Diagnostics panel; the camera's pose model is
   freed before the coach writes form feedback.
7. **Redesign:** one coach-led flow instead of separate tabs (Today → session → feedback, plan and food
   in a sheet), quick logging by typing, voice input, and a new dark-and-lime look.
