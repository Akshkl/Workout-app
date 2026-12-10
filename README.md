# Workout App: your AI personal trainer

A phone-first personal trainer. The app is hosted free on **GitHub Pages**; the AI coach and your data
live on **your own PC**, which your phone reaches through a free **Cloudflare Tunnel**. When the PC is off,
a small **backup AI model runs on the phone itself** and your data syncs back later.

- **Coach chat** that knows your profile, goals, injuries, workout log and form checks
- **Training and nutrition plans** generated for you, with calculated calorie and macro targets
- **Camera form check**: rep counting, per-rep scores and live voice cues for squats, push-ups and curls,
  analysed on the phone (video is never uploaded)
- **Workout log**, **simple accounts** for each person, works **offline** with automatic sync

👉 Full write-up of everything that was built, how it works and why: **[docs/WHAT_WE_BUILT.md](docs/WHAT_WE_BUILT.md)**

## Use it on your phone

**One-time setup on the PC** (Windows, macOS or Linux): install Python 3.11+, [Ollama](https://ollama.com/download)
and [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
(`winget install --id Cloudflare.cloudflared` / `brew install cloudflared`), then:

```bash
ollama pull llama3.1:8b
cd backend
python -m venv .venv
.venv/bin/pip install -r requirements.txt        # Windows: .venv\Scripts\pip install -r requirements.txt
```

**Every time:**

```bash
cd backend
.venv/bin/python serve.py                         # Windows: .venv\Scripts\python serve.py
```

It prints a link and a QR code. Scan it with your phone, create your account, fill in your profile.
Add it to your home screen to use it like an app. The tunnel address changes each time `serve.py`
restarts, so scan the new QR code (or paste the address in **Settings**).

**Backup coach:** on the phone, open **Settings → Backup coach → Download** once (about 0.7 GB, use Wi-Fi).
Needs Chrome on Android or Safari on iOS 26+.

**Family and friends:** set `SIGNUP_CODE=something` in `backend/.env` and share the code; each person gets their own
account and data. Without a code, only the first account can be created.

## Develop on the PC

```bash
./dev.sh          # backend on :8000 + frontend on http://localhost:5173 (no tunnel needed)
```

Tests: `cd backend && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/pytest` and
`cd frontend && npm test`.

## Deploy

Pushing to `main` runs `.github/workflows/deploy.yml`: tests, build (with the backup-coach model taken
from the `backup-model` branch of this repo), and publish to `https://<user>.github.io/<repo>/` (for this repo: https://akshkl.github.io/Workout-app/). One-time: repo **Settings → Pages →
Source: GitHub Actions**, then run **Actions → Store backup coach model → Run workflow** to put the
model files into the repository.

## Disclaimer

General fitness and nutrition guidance from AI models and simple pose heuristics, not medical advice.
See a doctor or physiotherapist about pain, injuries or medical conditions.
