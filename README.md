<div align="center">

# AIRSKY

**Sky-and-sea domain awareness from free, public data.**

AIRSKY watches **aircraft (ADS-B)** and **ships (AIS)** together on one dark, tactical map of
Pakistan, the Arabian Sea and the Gulf — and explains **GPS jamming, GPS spoofing, dark ships,
meetings at sea and emergencies over water** in plain language.
Its signature feature: interference that is **confirmed by both air and sea at once**.

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-WebSocket-009688?logo=fastapi&logoColor=white)
![DuckDB](https://img.shields.io/badge/DuckDB-analytics-FFF000?logo=duckdb&logoColor=black)
![React](https://img.shields.io/badge/React-TypeScript-61DAFB?logo=react&logoColor=black)
![MapLibre](https://img.shields.io/badge/MapLibre-deck.gl-0B1220)
[![CI](https://github.com/harisrk1/-AirSky/actions/workflows/ci.yml/badge.svg)](https://github.com/harisrk1/-AirSky/actions/workflows/ci.yml)
![Tests](https://img.shields.io/badge/tests-53%20backend%20%C2%B7%2044%20frontend-2dd4bf)

### ▶ [Open the live demo](https://harisrk1.github.io/-AirSky/) — no install, runs in your browser

### ▶ [See the story in 3D](https://harisrk1.github.io/-AirSky/3d/) — the night GPS failed over the Gulf, on a globe you can scroll through and then explore

### ▶ [Play Spot the spoof](https://harisrk1.github.io/-AirSky/play/) — five rounds a day from yesterday's real flights: find the false position, then find where GPS is failing

![AIRSKY — an interference event confirmed by both aircraft and ships](docs/screenshots/hero-mock.jpg)
<sub>Mock mode: a GPS-interference event over the Gulf of Oman, seen by aircraft (GPS quality collapses) and by ships (13–17 vessels “teleported” to one false spot inland) at the same time.</sub>

</div>

---

## Contents

- [What AIRSKY does](#what-airsky-does)
- [A real day: 17 June 2025](#a-real-day-17-june-2025)
- [Quick start](#quick-start)
- [How it works](#how-it-works)
- [The detectors](#the-detectors)
- [Project structure](#project-structure)
- [API](#api)
- [Testing](#testing)
- [Data sources & licences](#data-sources--licences)
- [Known limitations](#known-limitations)
- [Changes from the original plan](#changes-from-the-original-plan)
- [Scope & ethics](#scope--ethics)

---

## What AIRSKY does

| | Detection | What it means |
|---|---|---|
| 📡 | **GPS jamming** | Many aircraft in one area report bad GPS quality (NIC / NACp) at the same time |
| ✈ | **Aircraft GPS spoofing** | Positions that jump impossibly, GPS altitude drifting away from pressure altitude, many aircraft “snapping” to one false spot |
| ⚓ | **Ship GPS spoofing** | AIS positions that move at impossible speed or land kilometres inland; many ships at one identical position |
| ◆ | **Confirmed by air & sea** | Air interference and ship spoofing in the same place and time — two independent sensor systems agree |
| ◐ | **Dark ships** | A vessel stops broadcasting where other ships are still being heard (not just sailing out of range) |
| ⇄ | **At-sea rendezvous** | Two vessels side by side, nearly stopped, far offshore, for over an hour |
| ✚ | **Emergencies over water** | Squawk 7700 / 7600 over the sea, with the 5 nearest ships (distance + bearing) for search and rescue |

Everything comes with a **confidence score**, the **reasons** behind it, and a **plain-language
summary in Pakistan time**, e.g.

> *GPS interference over the Gulf of Oman, 131 km NNE of Muscat from 18 Jun 00:45 to 02:20 PKT. At its peak, 12 of 49 aircraft (24%) reported degraded GPS across 16 map cells. It lasted 1 h 35 min.*

Around that:

- **Live map** — aircraft, ships, H3 hexagon jamming heat-map, incident markers, and honest
  **hatched “no data” areas** (no coverage is never shown as “all clear”).
- **Alert feed + incident cards** — timeline, confidence and reasons, involved aircraft/ships, mini track map,
  and a **shareable link** (`/?incident=<id>`) that opens the map on that incident at its moment in time.
- **Flight / vessel detail** — track on the map with the moment GPS went bad marked, NIC/NACp chart.
- **Timeline** — scrub or play back any period at up to 15 min/s, across both domains.
- **Stats** — active incidents, most-jammed areas, activity at Karachi, Gwadar, Jebel Ali, Mumbai… ports and airports.
- **Weekly brief** — an auto-generated, intelligence-style report, exportable as **PDF or PNG**.
- **Three modes** — `live` (real feeds), `replay` (a downloaded real day), `mock` (synthetic world with scripted events, no keys, no internet).
- **Keyboard-driven** — <kbd>Space</kbd> play/pause · <kbd>←</kbd>/<kbd>→</kbd> step 5 min (<kbd>Shift</kbd> 1 h) ·
  <kbd>J</kbd>/<kbd>K</kbd> next/previous incident · <kbd>1</kbd>–<kbd>5</kbd> layers · <kbd>L</kbd> live · <kbd>Esc</kbd> close · <kbd>?</kbd> help.

---

## A real day: 17 June 2025

Replay mode runs the detectors over a full day of real adsb.lol data
(**2,246 aircraft, 1.73 million positions** over the focus region). On 17 June 2025 — during the
Israel–Iran conflict, when widespread GNSS interference was reported across the Gulf — AIRSKY found:

- **25 GPS-interference episodes**, the longest lasting **4 h 25 min**; the most affected area was the
  **Gulf of Oman near Muscat** (290 degraded-aircraft sightings, up to 100% of aircraft affected at once),
  followed by the Persian Gulf near Dubai and Abu Dhabi;
- **79 aircraft GPS-spoofing indications** — 53 impossible position jumps (up to 411 nm in one report)
  and 26 GPS-altitude anomalies.

![Real data — four hours of GPS interference over the Gulf, played back](docs/screenshots/demo-real-day.gif)
<sub>Real adsb.lol data, 17 June 2025, 21:00–01:00 PKT, stepped in 5-minute increments: interference cells flare up and move around the UAE, Strait of Hormuz and Gulf of Oman while traffic keeps flowing.</sub>

![Real data — GPS interference over the UAE and Gulf of Oman](docs/screenshots/real-jamming.jpg)
<sub>Replay mode, real adsb.lol data: red/amber hexagons = share of aircraft reporting degraded GPS; hatched = too few aircraft to judge.</sub>

![Real data — one aircraft's GPS quality collapsing near Dubai](docs/screenshots/flight-detail.jpg)
<sub>Flight detail: NIC/NACp along the track; the dashed amber segment on the map is where GPS was degraded.</sub>

<table>
<tr>
<td width="62%"><img src="docs/screenshots/brief.jpg" alt="Weekly brief"><br><sub>Weekly brief (exports to PDF / PNG)</sub></td>
<td width="38%"><img src="docs/screenshots/mobile.jpg" alt="Mobile layout"><br><sub>Mobile layout</sub></td>
</tr>
</table>

> These are automated *indications* from self-reported public broadcasts, not confirmed facts.
> The story of how the detectors were tuned against this day — false alarms went from 400+ to 79 — is in
> **[docs/CASE_STUDY.md](docs/CASE_STUDY.md)**.

---

## Quick start

### Option 0 — just look

**[harisrk1.github.io/-AirSky](https://harisrk1.github.io/-AirSky/)** is a static demo. In the top bar, switch between
the **real day** (17 June 2025), the **latest day** and the **simulated air + sea scenario**. The first two are
real adsb.lol data. It is pre-computed by AIRSKY's own API
([`scripts/export_demo.py`](scripts/export_demo.py)) and rebuilt by [GitHub Actions](.github/workflows/demo.yml)
on every push, so it needs no server. Map frames are 5 minutes apart, so playback steps rather than glides.
Run AIRSKY yourself for live data.

**The latest day refreshes itself every morning.** At 04:17 UTC the same workflow runs
[`scripts/build_latest.py`](scripts/build_latest.py). It finds the newest day that adsb.lol has published
(usually yesterday), downloads it (about 3.5 GB, streamed), and keeps only the region from 12:00 to 24:00 UTC.
It then runs every detector over that window and republishes the site. If that day can't be fetched, the site
keeps the day it already had. GitHub pauses scheduled workflows in a repository with no activity for 60 days;
if that happens, turn this one back on in the Actions tab.

**[harisrk1.github.io/-AirSky/3d](https://harisrk1.github.io/-AirSky/3d/)** tells the same data as a
scroll story on a WebGL globe (three.js): it flies from space to the Gulf of Oman, plays the real night of
17 June 2025 (the 3 h 30 min episode, the 411 nm position jump, the cells with no data), shows the
simulated air-and-sea confirmation, then hands you the globe to turn, zoom, play and tap. Every number
in its copy is filled from the exported data, and the simulated chapter is labelled on screen. It needs
WebGL; without it the story still reads in full. With *reduce motion* switched on, the camera cuts
between chapters instead of flying.

**[harisrk1.github.io/-AirSky/play](https://harisrk1.github.io/-AirSky/play/)** is *Spot the spoof*, a daily
game on the same globe. Each morning's build picks five rounds from the newest real day
([`scripts/game_rounds.py`](scripts/game_rounds.py)): three where four real flight paths play back and one
of them reports an impossible jump (the other three are real neighbours, chosen to include a coverage gap
and a hard turn, which look odd but are not spoofing), and two where every aircraft in the area is shown
at one moment and you tap where GPS is failing. The answers are AIRSKY's own detector results, and each
reveal explains why, with a link to that incident on the map. Scores are kept only in your browser; the
share button copies a spoiler-free line of squares.

**Support link.** The game's score screen, the end of the 3D story and the map's About page can show a quiet
"support the project" link. It stays hidden until an address is set: either in
[`frontend/src/support.ts`](frontend/src/support.ts), or without touching code as a repository variable named
`SUPPORT_URL` (Settings → Secrets and variables → Actions → Variables), which the next deploy picks up. Any
https page works (Patreon, GitHub Sponsors, Buy Me a Coffee, Ko-fi).

### Option 1 — Docker (one command)

```bash
docker compose up --build
```

Open **http://localhost:8000**. It starts in **mock mode**: about 20 seconds to build a synthetic
world with ~7 hours of history, then it keeps running in real time with new incidents appearing live.

### Option 2 — run it yourself

You need **Python 3.11+** and **Node.js 20+** (and optionally [uv](https://docs.astral.sh/uv/) for faster installs).

```bash
make setup      # creates backend/.venv and installs frontend packages
make dev        # backend on :8000 + frontend on http://localhost:5173
```

Open **http://localhost:5173**. Press `Ctrl+C` to stop both.

<details>
<summary>Without <code>make</code> (e.g. Windows)</summary>

```bash
cd backend
python -m venv .venv
.venv/bin/pip install -e ".[dev]"          # Windows: .venv\Scripts\pip install -e ".[dev]"
.venv/bin/uvicorn airsky.main:app --port 8000
```

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```
</details>

### The three modes

| Mode | Start it with | Needs | What you see |
|---|---|---|---|
| **mock** (default) | `make dev` | nothing | Synthetic aircraft + ships with every kind of incident scripted in (labelled **SIMULATED**) |
| **replay** | `make dev MODE=replay` | nothing (a 12-hour sample of 17 June 2025 is committed) | A real historical day of adsb.lol data, played back on the timeline |
| **live** | `make dev MODE=live` | internet; optional free keys | Real aircraft right now; real ships with an aisstream.io key |

<details>
<summary>What live mode looks like (real data, 1 December 2026)</summary>

![Live mode](docs/screenshots/live-mode.jpg)
<sub>189 real aircraft from adsb.lol + adsb.fi. Hatched = no volunteer receivers (most of Pakistan, Iran and the open sea);
the sea layer says “disabled” because no aisstream.io key is set — AIRSKY never pretends.</sub>
</details>

**Full-resolution replay day** (any date adsb.lol has published):

```bash
make download-history DATE=2025-06-17      # ~3.5 GB download, ~2 min to extract
make dev MODE=replay
```

**Live mode keys** — copy `.env.example` to `.env` and fill in what you have:

```bash
AIRSKY_MODE=live
AIRSKY_ADSBLOL_API_KEY=        # optional; free feeder key raises adsb.lol's limit from 500 to 7,200 requests/day
AIRSKY_AISSTREAM_API_KEY=      # free key from https://aisstream.io — without it the sea layer is off
```

Deployment notes (Fly.io, Railway, Render, Vercel/Netlify): **[docs/DEPLOY.md](docs/DEPLOY.md)**.

---

## How it works

```mermaid
flowchart LR
  subgraph Sources
    A1[adsb.lol live API]:::air
    A2[adsb.fi fallback]:::air
    A3[adsb.lol daily history<br/>split tar → Parquet]:::air
    S1[aisstream.io WebSocket]:::sea
    M[Mock world<br/>synthetic sky + sea<br/>+ scripted events]:::mock
  end
  subgraph Backend [FastAPI backend]
    I[Ingest<br/>budgeted pollers, replay loader] --> D[(DuckDB<br/>positions · jamming cells · incidents)]
    D --> P[Detection pipeline<br/>every 5 min of data]
    P -->|observations| IM[Incident manager<br/>merge · confidence · summaries]
    IM --> D
    IM --> X[Cross-domain correlator]
    X --> IM
  end
  A1 & A2 & A3 & S1 & M --> I
  D --> R[REST API]
  IM --> W[WebSocket /ws/live]
  R & W --> F[React + MapLibre + deck.gl<br/>map · alert feed · timeline · brief]
  classDef air fill:#0e3a47,stroke:#22d3ee,color:#e2e8f0
  classDef sea fill:#0b3b36,stroke:#2dd4bf,color:#e2e8f0
  classDef mock fill:#3b1442,stroke:#e879f9,color:#e2e8f0
```

- **One pipeline for everything.** Live/mock mode runs the detectors every minute on the newest data;
  replay and the mock back-fill step through history in the same 5-minute steps — the same code
  produces live and historical results.
- **DuckDB** holds positions, per-window jamming cells and incidents. Aggregations over a whole day
  (1.7 M rows) take milliseconds.
- **H3 hexagons** (resolution 4, ~22 km edge) are the common grid for jamming, coverage and the
  cross-domain “same place” test.
- **Being a good API citizen:** adsb.lol's free quota (500 requests/day per IP) is spread over the day
  (one request every ~3 min) and the gaps are filled from adsb.fi; `Retry-After` and back-off are respected,
  and the UI shows each source as online / degraded / offline instead of failing silently.
- **The mock world** is a pure function of time: 8-hour scripted scenario, ships on a sea-lane graph
  whose every segment is checked against the coastline, terrestrial AIS receivers with realistic range
  and fading reception, flights on great circles with invented airline codes.

---

## The detectors

All thresholds live in one documented file, [`backend/airsky/config.py`](backend/airsky/config.py), and can be
overridden with `AIRSKY_…` environment variables.

| Incident | Rule (defaults) | Guards against false alarms |
|---|---|---|
| **GPS jamming** | Aircraft degraded if most of its reports in a hexagon have NIC < 7 or NACp < 8; each aircraft counted once per cell per 15-min window. Ratio <2% none · 2–10% low · 10–30% medium · >30% high | <3 aircraft = **no data**, not “none”. An alert needs ≥3 *different* degraded aircraft; touching cells are one area; flickering areas re-open instead of spawning new alerts |
| **Aircraft spoofing** | Implied speed > 1,200 kt (jump > 5 nm); or GPS-minus-baro altitude shifts > 1,500 ft from that aircraft's *own normal offset* while NIC is low; ≥3 aircraft jumping to one spot = one strong incident | Only real ADS-B (no MLAT/TIS-B); the per-aircraft baseline matters — on hot Gulf days GPS altitude is normally 2,000+ ft above baro (a fixed rule produced 400 false alerts on the real day, the baseline rule 79) |
| **Ship spoofing** | Implied speed > 60 kn (jump > 1 nm); or ≥2 km inland outside ports; ≥3 ships at one spot grouped | Port radius exclusion; coarse-coastline tolerance |
| **Cross-domain** | Air incident (jamming / aircraft spoofing) + ship spoofing in the same or neighbouring H3 cell, ±30 min | One incident per event; confidence `1-(1-air)(1-sea)` |
| **Dark ship** | Steady reporter silent > 2 h; ≥2 other ships still heard nearby; its dead-reckoned position is also in coverage | Fading reception before the silence, or only ever heard occasionally = **coverage gap**, not flagged |
| **Rendezvous** | < 500 m apart, both < 2 kn, ≥ 60 min, > 20 nm offshore, not an anchorage | Fishing pairs and tugs / pilots / SAR craft ignored |
| **Emergency** | Squawk 7700 / 7600 over the sea | Lists the 5 nearest ships heard in the last 30 min |

---

## Project structure

```
airsky/
├── backend/
│   ├── airsky/
│   │   ├── main.py             FastAPI app (+ serves the built frontend in Docker)
│   │   ├── config.py           every setting & threshold, documented
│   │   ├── engine.py           modes, clock, ingest tasks, detection loop, WebSocket hub
│   │   ├── ingest/             adsb_client (live), adsb_replay, ais_client (aisstream),
│   │   │                       mock_world + adsb_mock + ais_mock (synthetic world)
│   │   ├── store/db.py         DuckDB schema and helpers
│   │   ├── detect/             jamming, spoofing, dark_ships, rendezvous, emergency,
│   │   │                       cross_domain, pipeline
│   │   ├── incidents.py        observations → incidents, confidence, plain-language summaries
│   │   ├── places.py           land, coasts, countries, ports, sea areas, "near X" descriptions
│   │   ├── stats.py, brief.py  stats panel and weekly brief
│   │   ├── api/                REST + WebSocket routes
│   │   └── static_data/        Natural Earth land/countries, OurAirports, ports & anchorages
│   └── tests/                  48 pytest tests, incl. the full scripted scenario
├── frontend/src/
│   ├── components/             MapView, LayerPanel, Timeline, AlertFeed, IncidentCard,
│   │                           DetailPanel, StatsPanel, MiniMap, TopBar, StatusOverlay
│   ├── pages/                  MapPage, BriefPage, AboutPage
│   ├── hooks/                  useStatus, useLive (WebSocket), useTimeline, useFetch
│   ├── lib/                    deck.gl layers, basemap, icons, theme, formatting (PKT)
│   └── globe/                  the 3D story (three.js, no framework): earth, layers (aircraft,
│                               ships, interference columns, coverage tiles, arcs), camera,
│                               story chapters, explore mode
│   └── play/                   Spot the spoof: rounds, scoring, flight-path ribbons, hex cells
├── frontend/3d/index.html      the 3D story page (a second Vite entry)
├── frontend/play/index.html    the game page (a third Vite entry)
├── scripts/                    download_history.py, seed_mock.py, build_static_data.py, dev.sh,
│                               export_demo.py (static demo + globe.json), build_latest.py
│                               (the daily latest real day), game_rounds.py (the game's
│                               daily rounds), build_globe_land.py
├── data/                       local data (git-ignored) + committed samples/
├── docs/                       DEPLOY.md, screenshots
├── Dockerfile, docker-compose.yml, Makefile, .env.example
```

---

## API

Interactive docs at **http://localhost:8000/docs**. Times are epoch milliseconds (UTC).

| Endpoint | |
|---|---|
| `GET /health` | liveness |
| `GET /api/status` | mode, clock, data range, source health, processing progress |
| `GET /api/aircraft?at=` · `GET /api/ships?at=` | latest position of every aircraft / ship at a moment |
| `GET /api/jamming?start=&end=` | H3 jamming cells for any window |
| `GET /api/coverage?start=&end=` | where aircraft / ships are actually being received |
| `GET /api/incidents?start=&end=&types=` · `GET /api/incidents/{id}` | incidents; detail includes tracks for the mini map |
| `GET /api/track/aircraft/{hex}` · `GET /api/track/ship/{mmsi}` | tracks with degraded / anomalous points flagged |
| `GET /api/stats` · `GET /api/brief` | stats panel and weekly brief |
| `WS /ws/live` | pushes status, live snapshots, jamming updates and incident events |

---

## Testing

```bash
make test        # 53 backend tests (pytest, ~30 s) + 44 frontend tests (vitest)
make lint        # ruff + mypy (backend) · oxlint + strict TypeScript (frontend)
```

[GitHub Actions](.github/workflows/ci.yml) runs the same checks on every push, then builds the Docker
image and smoke-tests it.

Every detector has small fixture tests with known answers (and negative cases), plus
`tests/test_scenario.py`, which runs the whole synthetic world through the pipeline and checks that:
the air + sea event becomes exactly **one** “Confirmed by air & sea” incident; ship spoofing off Mumbai
with no air interference is **not** confirmed; only the scripted tanker is a dark ship (ships leaving
coverage are not); the rendezvous pair, both aircraft-spoofing events and the 7700 emergency (with
5 nearest ships) are found; and synthetic ships never sail deep inland. The same scenario was also swept
across eight different start times (ship positions shift with the start time) to make sure the
detectors' answers don't depend on luck.

---

## Data sources & licences

| Data | Source | Licence |
|---|---|---|
| Aircraft (live + daily history) | [adsb.lol](https://www.adsb.lol/) | ODbL 1.0 — © adsb.lol contributors |
| Aircraft (live fallback) | [adsb.fi](https://adsb.fi/) open data | free for non-commercial use |
| Ships (live) | [aisstream.io](https://aisstream.io/) | free API key, terms of service |
| Basemap | [OpenFreeMap](https://openfreemap.org/) / [OpenMapTiles](https://openmaptiles.org/) | © OpenStreetMap contributors (ODbL) |
| Land, coastlines, countries | [Natural Earth](https://www.naturalearthdata.com/) via `world-atlas` | public domain |
| Airports | [OurAirports](https://ourairports.com/data/) | public domain |
| Ports & anchorages | hand-made list (`static_data/ports.json`) | — |

The committed sample in `data/samples/` is derived from adsb.lol data and is shared under ODbL 1.0.
Attribution is shown in the app footer, the About page and the weekly brief. The AIRSKY code is MIT-licensed.

---

## Known limitations

- **Coverage.** Volunteer ADS-B receivers are sparse over Pakistan, Iran and the open Arabian Sea;
  terrestrial AIS reaches ~40 nm offshore. AIRSKY hatches these areas instead of calling them clear.
- **Self-reported data.** ADS-B and AIS can be faulty, switched off or deliberately falsified; some
  aircraft have old avionics that always report low accuracy.
- **No free historical AIS.** In replay mode, ships are simulated background (clearly labelled) and maritime
  alerts are switched off — only the aircraft are real.
- **adsb.lol's free quota** (500 requests/day per IP) means live mode without a key polls each region
  only every few minutes; adsb.fi fills the gaps (non-commercial use only).
- **Jamming vs spoofing** is not always separable from ADS-B alone; AIRSKY reports both signals and lets
  the cross-domain check add confidence.
- Sea-area names use approximate outlines; DuckDB is single-process (fine for one server instance).

---

## Changes from the original plan

| Plan | What changed, and why |
|---|---|
| airplanes.live as a backup source | It now requires emailing for access → adsb.fi is the fallback; airplanes.live remains optional in config |
| adsb.lol free API | Now limited to 500 requests/day per IP → budgeted poller that spreads requests and reads `x-ratelimit-remaining`; key support via `.env` |
| Mock mode = replay + synthetic AIS | Mock mode also generates **synthetic aircraft**, so the air + sea test scenario runs with no downloads; replay keeps the real aircraft |
| One database | One DuckDB file **per mode**, so real and simulated data never mix |
| Altitude-mismatch spoofing rule | Fixed 1,500 ft difference replaced by a change **relative to each aircraft's own offset** after the real 17 June data showed 2,000+ ft offsets are normal in Gulf summer heat |
| Natural Earth download | `naciscdn.org` was unreachable; the same Natural Earth data comes from the `world-atlas` npm package |
| Docker Compose with separate services | One container serves API + built frontend (simplest deploy); separate hosting is documented |
| Tooling versions | Latest stable at build time: Vite 8, TypeScript 7, Tailwind 4, MapLibre 6, deck.gl 9, DuckDB 2, pandas 3 |

---

## Scope & ethics

AIRSKY is **defensive and informational**: interference awareness, maritime safety, search and rescue,
and education. It uses only free, public, openly licensed civilian broadcasts; respects providers'
rate limits; drops aircraft whose owners opted out of display (LADD / PIA); and has no features for
targeting, weapons or tracking individuals. Detections are leads to verify, not proof.
