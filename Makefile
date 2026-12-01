# AIRSKY — common commands.  Run `make help` to list them.
SHELL := /bin/bash
PY := backend/.venv/bin/python
DATE ?= 2025-06-17

.PHONY: help setup dev backend frontend test lint build seed download-history static-data docker clean-db

help:  ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

setup:  ## Install backend (Python venv) and frontend (npm) dependencies
	@command -v uv >/dev/null && (cd backend && uv venv .venv && uv pip install --python .venv/bin/python -e ".[dev]") \
	  || (cd backend && python3 -m venv .venv && .venv/bin/pip install -e ".[dev]")
	cd frontend && npm install

dev:  ## Run backend + frontend together (http://localhost:5173). Optional: make dev MODE=replay
	$(if $(MODE),AIRSKY_MODE=$(MODE)) ./scripts/dev.sh

backend:  ## Run only the backend API on :8000 (optional MODE=replay|mock|live)
	cd backend && $(if $(MODE),AIRSKY_MODE=$(MODE)) .venv/bin/uvicorn airsky.main:app --reload --port 8000 --reload-dir airsky

frontend:  ## Run only the frontend dev server on :5173
	cd frontend && npm run dev

test:  ## Run the backend and frontend test-suites
	cd backend && .venv/bin/pytest -q
	cd frontend && npm test

lint:  ## Lint + type-check both halves (ruff, mypy, oxlint, strict TypeScript)
	cd backend && .venv/bin/ruff check airsky tests ../scripts && .venv/bin/mypy airsky
	cd frontend && npx oxlint && npx tsc -b

build:  ## Production build of the frontend (served by the backend at /)
	cd frontend && npm run build

seed:  ## Pre-generate mock data into the database (optional; mock mode does this itself)
	$(PY) scripts/seed_mock.py

download-history:  ## Download + extract one adsb.lol history day: make download-history DATE=2025-06-17
	$(PY) scripts/download_history.py --date $(DATE)

static-data:  ## Rebuild land/country/airport static files (already committed)
	$(PY) scripts/build_static_data.py

docker:  ## Build and run everything in Docker (mock mode)
	docker compose up --build

clean-db:  ## Delete the local database (it is rebuilt on next start)
	rm -f data/airsky*.duckdb data/airsky*.duckdb.wal
