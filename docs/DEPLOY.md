# Deploying AIRSKY

AIRSKY is one Python service (FastAPI + DuckDB) and one static React app. You can
ship them **together in one container** (simplest) or **separately** (API on a
container host, frontend on a static host).

> Mock mode needs no keys and no outbound internet, so it is the safest public demo.
> Replay mode ships with a committed 12-hour sample of real data.

---

## Option 0 — static demo on GitHub Pages (already set up)

The [`demo.yml`](../.github/workflows/demo.yml) workflow runs `scripts/export_demo.py` (AIRSKY's API,
in-process, over the committed real-data sample and the scripted simulated world), builds the frontend
with `VITE_DEMO=1`, and pushes the result to the `gh-pages` branch on every push to `main`.
GitHub serves it at **https://harisrk1.github.io/-AirSky/** (Settings → Pages → *Deploy from a branch* → `gh-pages`).

Build it locally: `cd frontend && npm run build:demo && python ../scripts/export_demo.py --out dist-demo/demo`.

The same build includes the 3D story at **/-AirSky/3d/** (`frontend/3d/index.html`, a second Vite entry).
It reads `demo/real/globe.json` and `demo/sim/globe.json`, which `export_demo.py` writes next to the map
data. Its world outline, `frontend/src/globe/assets/land.json`, is committed; rebuild it with
`python scripts/build_globe_land.py` (Natural Earth via world-atlas, public domain). To work on it locally,
export the data once into `frontend/public/demo` (`python ../scripts/export_demo.py --out public/demo`
from `frontend/`), run `npm run dev` and open http://localhost:5173/3d/. In Docker, the backend serves it at `/3d/`.

---

## Option A — one container (recommended)

The repository's `Dockerfile` builds the frontend and serves it from the API on port 8000.

```bash
docker compose up --build          # http://localhost:8000
AIRSKY_MODE=replay docker compose up --build
```

### Fly.io

```bash
fly launch --no-deploy             # detects the Dockerfile; choose a name + region (e.g. "bom" Mumbai)
fly volumes create airsky_data --size 1
# in fly.toml add:
#   [mounts]
#     source = "airsky_data"
#     destination = "/app/data"
#   [env]
#     AIRSKY_MODE = "mock"
fly deploy
```

### Railway / Render

1. New project → *Deploy from GitHub repo* → it builds the `Dockerfile`.
2. Variables: `AIRSKY_MODE=mock` (or `live` + `AIRSKY_ADSBLOL_API_KEY`, `AIRSKY_AISSTREAM_API_KEY`).
3. Add a volume mounted at `/app/data` so the DuckDB file survives restarts.
4. Expose port **8000**; health check path **/health**.

Memory: 512 MB is enough for mock mode; give replay mode with a full downloaded day 1 GB.

---

## Option B — API and frontend separately

### API (Fly.io / Railway / Render)

Deploy the same Dockerfile as above, then allow your frontend's origin:

```
AIRSKY_CORS_ORIGINS=["https://airsky.vercel.app"]
```

### Frontend (Vercel / Netlify)

| Setting | Value |
|---|---|
| Root directory | `frontend` |
| Build command | `npm run build` |
| Output directory | `dist` |
| Environment variable | `VITE_API_BASE=https://your-airsky-api.fly.dev` |

Single-page-app routing: add a rewrite of `/*` to `/index.html`
(Vercel: `vercel.json` → `{"rewrites": [{"source": "/(.*)", "destination": "/index.html"}]}`;
Netlify: `_redirects` → `/* /index.html 200`).

The WebSocket (`/ws/live`) uses the same host as `VITE_API_BASE` (`https` → `wss`).

---

## Live mode in production

* **adsb.lol** allows 500 requests/day per IP without a key. AIRSKY spreads that over
  the day (one request every ~3 minutes) and fills the gaps from **adsb.fi**
  (non-commercial use only). A free feeder key (`AIRSKY_ADSBLOL_API_KEY`) raises the
  quota to 7,200/day; raise `AIRSKY_ADSBLOL_DAILY_BUDGET` to match.
* **aisstream.io** needs a free API key (`AIRSKY_AISSTREAM_API_KEY`). Without one the sea
  layer shows "disabled" (or simulated ships if `AIRSKY_LIVE_MOCK_SHIPS_WITHOUT_KEY=true`,
  in which case maritime alerts are switched off).
* Keep keys in your host's secret manager, never in the repository.
* Raw positions are kept for `AIRSKY_RETENTION_DAYS` (default 7); incidents forever.
