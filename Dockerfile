# AIRSKY — one container: FastAPI backend + the built React frontend.
#   docker compose up --build      →  http://localhost:8000   (mock mode, no keys needed)

# ---------- 1. build the frontend ----------
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------- 2. Python runtime ----------
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    AIRSKY_MODE=mock
WORKDIR /app

COPY backend/pyproject.toml backend/
COPY backend/airsky backend/airsky
RUN pip install --no-cache-dir -e ./backend
COPY scripts scripts
COPY data/samples data/samples
COPY --from=web /web/dist frontend/dist
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')" || exit 1
WORKDIR /app/backend
CMD ["uvicorn", "airsky.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
