#!/usr/bin/env bash
# Start the backend (port 8000) and frontend (port 5173) together. Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d backend/.venv ]; then
  python3 -m venv backend/.venv
  backend/.venv/bin/pip install -r backend/requirements.txt
fi
if [ ! -d frontend/node_modules ]; then
  (cd frontend && npm install && npm run setup:pose)
fi

ENV_FILE=()
[ -f backend/.env ] && ENV_FILE=(--env-file .env)

(cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000 "${ENV_FILE[@]}") &
BACKEND=$!
trap 'kill $BACKEND 2>/dev/null' EXIT
cd frontend && npm run dev
