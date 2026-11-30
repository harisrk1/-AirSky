#!/usr/bin/env bash
# Run the AIRSKY backend (FastAPI on :8000) and frontend (Vite on :5173) together.
# Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -x backend/.venv/bin/uvicorn ] || [ ! -d frontend/node_modules ]; then
  echo "First run? Installing dependencies with 'make setup'…"
  make setup
fi

cleanup() {
  echo
  echo "Stopping AIRSKY…"
  kill 0 2>/dev/null || true
}
trap cleanup INT TERM EXIT

echo "▶ backend  → http://127.0.0.1:8000  (mode: ${AIRSKY_MODE:-from .env or mock})"
(cd backend && .venv/bin/uvicorn airsky.main:app --host 0.0.0.0 --port 8000 --reload --reload-dir airsky) &

echo "▶ frontend → http://localhost:5173"
(cd frontend && npm run dev -- --host 0.0.0.0) &

wait
