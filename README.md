# Workout App: your local AI personal trainer

A full-stack personal trainer that runs on your own machine:

- **Coach chat**: a local LLM (via [Ollama](https://ollama.com)) that knows your profile, goals, injuries,
  training log and form-check results, and answers questions about training, diet and recovery.
- **Plans**: generates a weekly training plan and a nutrition plan tailored to you.
- **Nutrition targets**: calories and macros calculated with the Mifflin-St Jeor equation (deterministic,
  not left to the LLM).
- **Form check (computer vision)**: uses your webcam and MediaPipe Pose *in the browser* to count reps, score
  each rep and give live on-screen and voice cues. Then the coach writes feedback on the session.
  Video never leaves your device.
- **Workout log**: exercises, sets, reps, weight, effort and notes, all used by the coach.

Everything is stored locally in SQLite. Nothing is sent to the cloud.

## Quick start

Prerequisites: Python 3.11+, Node 20+, [Ollama](https://ollama.com/download).

```bash
# 1. Get a local model (any chat model works; pick one that fits your hardware)
ollama pull llama3.1:8b

# 2. Start everything
./dev.sh
```

Open http://localhost:5173 and fill in your **Profile** first.

### Choosing a model

Set `LLM_MODEL` in `backend/.env` (copy `backend/.env.example`). Rough guide:

| Hardware | Suggested size |
|---|---|
| 8 GB RAM / no GPU | 3-4B models (e.g. `llama3.2:3b`) |
| 16 GB RAM or 8 GB VRAM | 7-9B models (e.g. `llama3.1:8b`) |
| 24 GB+ VRAM / Apple Silicon 32 GB+ | 14-32B models for noticeably better plans |

Any OpenAI-compatible server (llama.cpp `llama-server`, LM Studio, vLLM) also works:
set `LLM_PROVIDER=openai` and `LLM_BASE_URL` (e.g. `http://localhost:8080`).

## Form check tips

| Exercise | Camera setup | What it checks |
|---|---|---|
| Squat | Side-on, 2-3 m away, full body visible | Depth (knee angle), chest up (torso lean) |
| Push-up | Floor level, side-on | Depth (elbow angle), hips sagging or piked |
| Bicep curl | Side-on, working arm nearest the camera | Full range, elbow drift, torso swing |

Good lighting and fitted clothing help tracking. "Lite" pose model is faster; "Full" is more accurate.
`npm run setup:pose` stores the pose model locally so it works offline; otherwise it loads from a CDN.

Adding an exercise is a single entry in `frontend/src/pose/exercises.ts`: the joint angle that drives the
rep, its thresholds, and per-frame form checks.

## Project layout

```
backend/            FastAPI + SQLModel (SQLite)
  app/coach.py      builds the coach's context (profile, targets, workouts, form checks, plans) + prompts
  app/llm.py        streaming client for Ollama / OpenAI-compatible servers
  app/nutrition.py  BMR / TDEE / macro targets
  app/routers/      profile, workouts, form sessions, chat & plans
frontend/           React + Vite + TypeScript
  src/pose/         MediaPipe loader, joint-angle geometry, rep counter, exercise rules
  src/pages/        Dashboard, Coach, Plans, Form check, Workouts, Profile
```

## Tests

```bash
cd backend && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/pytest
cd frontend && npm test
```

## Disclaimer

This app gives general fitness and nutrition guidance from a local AI model and simple pose heuristics.
It is not medical advice. Talk to a doctor or physiotherapist about pain, injuries or medical conditions.
