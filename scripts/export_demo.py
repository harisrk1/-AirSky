"""
Export AIRSKY to static JSON files for the public, server-less demo (GitHub Pages).

Two datasets are produced, and optionally a third:

  * real   — the committed sample of REAL adsb.lol data (17 June 2025, 12:00–24:00 UTC),
             run through every air detector. No ships (no free historical AIS exists).
  * sim    — the scripted synthetic world (aircraft + ships + every kind of incident,
             including the "confirmed by air & sea" event), at a fixed date.
  * latest — (with --latest) the most recent published day of REAL adsb.lol data, prepared by
             scripts/build_latest.py and refreshed every day by .github/workflows/daily.yml.

Every file is produced by calling AIRSKY's own REST API in-process, so the demo
shows exactly what the real app would. The frontend's demo mode (VITE_DEMO=1)
reads these files instead of talking to a backend.

Usage:
    python scripts/export_demo.py --out frontend/public/demo
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
import time
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

import game_rounds  # noqa: E402
import h3  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from airsky.config import PACKAGE_DIR, Settings  # noqa: E402
from airsky.engine import Engine, SourceStatus  # noqa: E402
from airsky.geo import bearing_deg, haversine_km  # noqa: E402
from airsky.ingest import adsb_replay  # noqa: E402
from airsky.ingest.adsb_mock import MockSky  # noqa: E402
from airsky.ingest.ais_mock import MockSea  # noqa: E402
from airsky.main import create_app  # noqa: E402
from airsky.store.db import AIRCRAFT_COLS, SHIP_COLS  # noqa: E402

STEP_MS = 5 * 60_000          # one map frame every 5 minutes of data time
CHUNK_MS = 3_600_000          # frames are grouped into one file per hour
SIM_T0 = datetime(2026, 1, 15, 3, 0, tzinfo=UTC).timestamp()  # 08:00 PKT
SIM_HOURS = 8.5


def _write(path: Path, data: Any) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(data, separators=(",", ":"), default=str)
    path.write_text(raw)
    return len(raw)


# --------------------------------------------------------------------------- #
# Compact encodings (the demo client in frontend/src/api/demo.ts expands them)
# --------------------------------------------------------------------------- #
LEVELS = ["none", "low", "medium", "high", "no_data"]


def _i(v: Any) -> int | None:
    return None if v is None else int(round(v))


def _ac(a: dict[str, Any]) -> list[Any]:
    return [a["hex"], a["callsign"], a["type"], round(a["lat"], 4), round(a["lon"], 4), a["alt"], a["alt_geom"],
            _i(a["gs"]), _i(a["track"]), a["nic"], a["nac_p"], a["squawk"], int(a["ground"]), int(a["degraded"]),
            int(a["emergency"]), a["ts"]]


def _ship(x: dict[str, Any]) -> list[Any]:
    return [x["mmsi"], x["name"], x["ship_type"], x["type_label"], round(x["lat"], 4), round(x["lon"], 4),
            x["sog"], _i(x["cog"]), _i(x["heading"]), x["ts"], x["flagged"]]


def _cell(c: dict[str, Any]) -> list[Any]:
    return [c["h3"], c["total"], c["degraded"], c["ratio"], LEVELS.index(c["level"])]


def _thin(points: list[dict[str, Any]], every_ms: int, keep: Any) -> list[dict[str, Any]]:
    """One point per `every_ms`, but always keep flagged points and the first/last."""
    out: list[dict[str, Any]] = []
    last_t = -1e18
    for i, p in enumerate(points):
        if p["ts"] - last_t >= every_ms or keep(p) or i == len(points) - 1:
            out.append(p)
            last_t = p["ts"]
    return out


# --------------------------------------------------------------------------- #
# One compact file for the 3D globe page (frontend/3d, read by src/globe/data.ts)
# --------------------------------------------------------------------------- #
TU_MS = 10_000  # globe times are stored in 10-second units after t0


def _area(title: str) -> str:
    return title.split(" — ", 1)[1] if " — " in title else title


def _globe(name: str, e: Engine, first: int, last: int, air: dict[int, dict[str, Any]],
           sea: dict[int, dict[str, Any]], jam: dict[int, dict[str, Any]],
           incidents: list[dict[str, Any]]) -> dict[str, Any]:
    """Everything the 3D page draws, in one small file.

    Positions are hundredths of a degree (~1 km), altitudes are flight levels
    (100 ft), times are 10-second units after `t0`. Each moving thing keeps a
    flat list of samples so the page can interpolate it smoothly.
    """
    frames = list(range(first, last + 1, STEP_MS))

    def tu(ms: float) -> int:
        return round((ms - first) / TU_MS)

    # Aircraft: [tu, lat, lon, FL, degraded] per sample
    flat_air = {int(t): v for ch in air.values() for t, v in ch.items()}
    ac: dict[str, dict[str, Any]] = {}
    for t in frames:
        for a in flat_air.get(t, []):
            hx, cs, typ, lat, lon, alt, _ag, _gs, _trk, _nic, _nacp, _sq, ground, deg, emerg, ts = a
            rec = ac.setdefault(hx, {"c": "", "y": typ or "", "e": 0, "p": []})
            rec["c"] = rec["c"] or (cs or "").strip()
            rec["e"] |= int(emerg)
            s = [tu(ts), round(lat * 100), round(lon * 100), 0 if ground or alt is None else max(0, round(alt / 100)),
                 int(deg)]
            if rec["p"] and rec["p"][-5] == s[0]:
                continue  # same report seen in two frames
            rec["p"] += s
    aircraft = [[hx, r["c"], r["y"], r["e"], r["p"]] for hx, r in ac.items() if len(r["p"]) >= 10]

    # Ships (simulated world only): [tu, lat, lon, flagged] per sample
    ships: list[list[Any]] = []
    if sea:
        flat_sea = {int(t): v for ch in sea.values() for t, v in ch.items()}
        sh: dict[int, dict[str, Any]] = {}
        for t in frames:
            for x in flat_sea.get(t, []):
                mmsi, nm, _st, label, lat, lon, _sog, _cog, _hd, ts, flagged = x
                rec = sh.setdefault(int(mmsi), {"n": nm or "", "y": label or "", "p": []})
                s = [tu(ts * 1000 if ts < 1e12 else ts), round(lat * 100), round(lon * 100), int(bool(flagged))]
                if rec["p"] and rec["p"][-4] == s[0]:
                    continue
                rec["p"] += s
        ships = [[m, r["n"], r["y"], r["p"]] for m, r in sh.items() if len(r["p"]) >= 8]

    # Interference cells per frame: columns for levels 1–3, plus measured-clear and no-data cells
    cells: list[str] = []
    ci: dict[str, int] = {}

    def cid(h: str) -> int:
        if h not in ci:
            ci[h] = len(cells)
            cells.append(h)
        return ci[h]

    flat_jam = {int(t): v for ch in jam.values() for t, v in ch.items()}
    jam_frames = []
    for t in frames:
        hot: list[int] = []
        clear: list[int] = []
        gaps: list[int] = []
        for h3c, total, degraded, _ratio, lvl in sorted(flat_jam.get(t, [])):
            if lvl in (1, 2, 3):
                hot += [cid(h3c), total, degraded, lvl]
            elif lvl == 0:
                clear.append(cid(h3c))
            else:
                gaps.append(cid(h3c))
        jam_frames.append({"i": hot, "c": clear, "n": gaps})

    # The incidents the story and the explore mode point at
    def base(i: dict[str, Any]) -> dict[str, Any]:
        return {"id": i["id"], "type": i["type"], "start": i["start"], "end": i["end"],
                "lat": round(i["lat"], 3), "lon": round(i["lon"], 3), "conf": i["confidence"],
                "title": i["title"], "area": _area(i["title"]), "summary": i["summary"]}

    out_inc: list[dict[str, Any]] = []
    for i in incidents:
        b, d = base(i), i.get("details") or {}
        if i["type"] in ("spoof_air", "spoof_sea") and "spoofed_lat" in d:
            b |= {"to": [round(d["spoofed_lat"], 3), round(d["spoofed_lon"], 3)], "nm": d.get("max_jump_nm"),
                  "kt": d.get("max_speed_kt"), "n": len(i.get("entities") or []),
                  "ids": [str(x["id"]) for x in (i.get("entities") or [])][:40]}
        elif i["type"] == "jamming":
            b |= {"cells": [cid(c) for c in i.get("cells") or []]}
        elif i["type"] == "cross_domain":
            b |= {"ships": d.get("ships"), "aircraft": d.get("aircraft"), "km": d.get("distance_km"),
                  "cells": [cid(c) for c in i.get("cells") or []]}
        elif i["type"] == "emergency":
            b |= {"hex": d.get("hex"), "near": [[s["name"], s["distance_km"]] for s in d.get("nearest_ships", [])][:5]}
        elif i["type"] == "dark_ship":
            b |= {"mmsi": d.get("mmsi"), "silent_s": d.get("silent_s"),
                  "back": [round(d.get("reappear_lat") or i["lat"], 3), round(d.get("reappear_lon") or i["lon"], 3)]}
        elif i["type"] == "rendezvous":
            b |= {"pair": [d.get("name_a"), d.get("name_b")], "min": d.get("duration_min")}
        out_inc.append(b)

    # Facts the story quotes, computed from exactly what the globe shows
    jams = [i for i in incidents if i["type"] == "jamming"]
    longest = max(jams, key=lambda i: i["end"] - i["start"]) if jams else None
    jumps = [i for i in incidents if i["type"] == "spoof_air" and (i.get("details") or {}).get("max_jump_nm")]
    biggest = max(jumps, key=lambda i: i["details"]["max_jump_nm"]) if jumps else None
    n_pos = e.db.rows("SELECT count(*) AS n FROM aircraft_positions")[0]["n"]
    facts: dict[str, Any] = {
        "aircraft": len(ac), "positions": int(n_pos),
        "episodes": len(jams), "spoofing": sum(1 for i in incidents if i["type"].startswith("spoof")),
        "longest": longest and {"id": longest["id"], "min": round((longest["end"] - longest["start"]) / 60_000),
                                "area": _area(longest["title"]), "lat": longest["lat"], "lon": longest["lon"]},
        "jump": biggest and {"id": biggest["id"], "nm": biggest["details"]["max_jump_nm"],
                             "kt": biggest["details"]["max_speed_kt"], "callsign": biggest["details"].get("callsign"),
                             "start": biggest["start"]},
    }
    # Cell shapes for the page, so it needs no H3 library: centre, the bearing and the
    # distance from the centre to the first corner (cells at this size are near-regular hexagons)
    geo: list[int] = []
    for c in cells:
        lat, lon = h3.cell_to_latlng(c)
        vlat, vlon = h3.cell_to_boundary(c)[0]
        geo += [round(lat * 1000), round(lon * 1000), round(bearing_deg(lat, lon, vlat, vlon) * 10),
                round(haversine_km(lat, lon, vlat, vlon) * 10)]

    return {"v": 1, "ds": name, "t0": first, "tu": TU_MS, "step": STEP_MS, "n": len(frames),
            "synthetic": name == "sim", "facts": facts, "cells": cells, "geo": geo, "jam": jam_frames,
            "aircraft": aircraft, "ships": ships, "incidents": out_inc}


# --------------------------------------------------------------------------- #
# Build the two worlds
# --------------------------------------------------------------------------- #
def replay_engine(path: Path, label: str) -> Engine:
    """An engine over a file of real adsb.lol positions (already cut to the region and thinned)."""
    s = Settings(mode="replay", db_in_memory=True, _env_file=None)  # type: ignore[call-arg]
    e = Engine(s)
    adsb_replay.load_file(e.db, path, s)
    src = e.sources["adsb_history"] = SourceStatus("adsb.lol history", "air")
    src.set("online", label)
    sea = e.sources["ais"] = SourceStatus("AIS", "sea")
    sea.set("disabled", "No free historical AIS exists — the real day shows aircraft only")
    return e


def real_engine() -> Engine:
    sample = ROOT / "data" / "samples" / "adsb_2025-06-17_sample.parquet"
    return replay_engine(sample, "Real data · 17 Jun 2025 · 12:00–24:00 UTC (30 s sample)")


def sim_engine() -> Engine:
    s = Settings(mode="mock", db_in_memory=True, _env_file=None)  # type: ignore[call-arg]
    e = Engine(s)
    sky = MockSky(SIM_T0, s.mock_seed, s.mock_aircraft)
    sea = MockSea(SIM_T0, s.mock_seed, s.mock_ships)
    end = SIM_T0 + SIM_HOURS * 3600
    t = SIM_T0
    while t < end:
        b = min(end, t + 3600)
        e.db.insert_df("aircraft_positions", sky.reports(t, b, s.h3_resolution, s.bbox), AIRCRAFT_COLS)
        e.db.insert_df("ship_positions", sea.reports(t, b, s.h3_resolution, s.bbox), SHIP_COLS)
        t = b
    e.sources["mock_air"] = SourceStatus("Simulated ADS-B", "air", synthetic=True)
    e.sources["mock_air"].set("online", "Synthetic flights with scripted events")
    e.sources["mock_sea"] = SourceStatus("Simulated AIS", "sea", synthetic=True)
    e.sources["mock_sea"].set("online", "Synthetic ships with scripted events")
    return e


# --------------------------------------------------------------------------- #
# Export
# --------------------------------------------------------------------------- #
def export(name: str, e: Engine, out: Path) -> None:
    t_start = time.time()
    lo, hi = e.data_range()
    assert lo is not None and hi is not None
    print(f"[{name}] detecting over {(hi - lo) / 3600:.1f} h …", flush=True)
    e.pipeline.run_range(lo, hi)
    e.clock.freeze(hi)
    e.progress = {"stage": "ready", "fraction": 1.0}

    app = create_app()
    app.state.engine = e
    c = TestClient(app)  # no lifespan: we use the engine built above

    def get(path: str, **params: Any) -> Any:
        r = c.get(path, params=params)
        r.raise_for_status()
        return r.json()

    d = out / name
    if d.exists():
        shutil.rmtree(d)
    status = get("/api/status")
    first = math.ceil(lo * 1000 / STEP_MS) * STEP_MS
    last = math.floor(hi * 1000 / STEP_MS) * STEP_MS
    sizes: dict[str, int] = defaultdict(int)

    sizes["meta"] += _write(d / "meta.json", {
        "dataset": name, "status": status, "config": e.s.public(),
        "frames": {"first": first, "last": last, "step": STEP_MS, "chunk": CHUNK_MS},
        "aircraft_window_s": 60 if name == "sim" else 300,
    })

    # Map frames, one file per hour per layer
    air: dict[int, dict[str, Any]] = defaultdict(dict)
    sea: dict[int, dict[str, Any]] = defaultdict(dict)
    jam: dict[int, dict[str, Any]] = defaultdict(dict)
    for t in range(first, last + 1, STEP_MS):
        chunk = t // CHUNK_MS * CHUNK_MS
        air[chunk][str(t)] = [_ac(a) for a in get("/api/aircraft", at=t, window=60 if name == "sim" else 300)["aircraft"]]
        if name == "sim":
            sea[chunk][str(t)] = [_ship(x) for x in get("/api/ships", at=t, window=1800)["ships"]]
        jam[chunk][str(t)] = [_cell(x) for x in get("/api/jamming", start=t - 15 * 60_000, end=t)["cells"]]
    for chunk in air:
        sizes["air"] += _write(d / "frames" / f"air-{chunk}.json", air[chunk])
        sizes["jam"] += _write(d / "frames" / f"jam-{chunk}.json", jam[chunk])
        if name == "sim":
            sizes["sea"] += _write(d / "frames" / f"sea-{chunk}.json", sea[chunk])

    # 24-hour jamming view (hourly) and coverage (every 15 min)
    jam24 = {str(t): [_cell(x) for x in get("/api/jamming", start=max(lo * 1000, t - 86_400_000) - 1, end=t)["cells"]]
             for t in range(first, last + 1, CHUNK_MS)}
    sizes["jam24"] += _write(d / "frames" / "jam24.json", jam24)
    cov = {}
    for t in range(first, last + 1, 15 * 60_000):
        cv = get("/api/coverage", start=max(lo * 1000, t - 3_600_000 + 1), end=t)
        cov[str(t)] = {"air": cv["air"], "sea": cv["sea"]}
    sizes["cov"] += _write(d / "frames" / "coverage.json", cov)

    # Incidents, details, stats, brief
    inc = get("/api/incidents", start=lo * 1000, end=hi * 1000 + 60_000, limit=2000)

    # Where should the demo open? Sim: inside the air+sea event. Real: the frame with most interference.
    cross = [i for i in inc["incidents"] if i["type"] == "cross_domain"]
    if cross:
        start_at = (cross[0]["start"] + cross[0]["end"]) / 2
    else:
        # most degraded aircraft inside medium/high cells
        hot = {int(t): sum(c[2] for c in cells if c[4] in (2, 3)) for ch in jam.values() for t, cells in ch.items()}
        start_at = max(hot, key=lambda t: hot[t]) if hot else last
    start_at = math.floor(start_at / STEP_MS) * STEP_MS
    meta = json.loads((d / "meta.json").read_text())
    meta["status"]["start_at"] = start_at
    _write(d / "meta.json", meta)
    sizes["incidents"] += _write(d / "incidents.json", inc)
    sizes["globe"] += _write(d / "globe.json", _globe(name, e, first, last, air, sea, jam, inc["incidents"]))
    if name != "sim":
        # "Spot the spoof" rounds from this real day (frontend/play)
        day = datetime.fromtimestamp(lo, UTC)
        flat_jam = {int(t): v for ch in jam.values() for t, v in ch.items()}
        game = game_rounds.build(e, inc["incidents"], flat_jam, f"{day:%Y-%m-%d}",
                                 f"{day.day} {day:%b %Y}")
        for r in game["rounds"]:
            if r["kind"] == "zone":
                r["area"] = _area(r["title"])
        sizes["game"] += _write(d / "game.json", game)
    details = {}
    for i in inc["incidents"]:
        det = get(f"/api/incidents/{i['id']}")
        for tr in det["tracks"]:
            pts = tr["points"]
            tr["points"] = pts[:: max(1, len(pts) // 200)]
        details[i["id"]] = det
    sizes["details"] += _write(d / "details.json", details)
    sizes["stats"] += _write(d / "stats.json", get("/api/stats", start=lo * 1000, end=hi * 1000))
    sizes["brief"] += _write(d / "brief.json", get("/api/brief", end=hi * 1000))

    # Tracks (compact arrays, bucketed by the last hex digit / mmsi digit)
    hexes = [r["hex"] for r in e.db.rows("SELECT DISTINCT hex FROM aircraft_positions")]
    buckets: dict[str, dict[str, Any]] = defaultdict(dict)
    for h in hexes:
        tr = get(f"/api/track/aircraft/{h}", start=lo * 1000, end=hi * 1000)
        pts = _thin(tr["points"], 120_000, lambda p: p["degraded"])
        buckets[h[-1]][h] = {
            "label": tr["label"], "type": tr["type"],
            # [ts, lat, lon, alt, alt_geom, gs, nic, nac_p, squawk, degraded]
            "p": [[p["ts"], round(p["lat"], 4), round(p["lon"], 4), p["alt"], p["alt_geom"], _i(p["gs"]), p["nic"],
                   p["nac_p"], p["squawk"], int(p["degraded"])] for p in pts],
        }
    for k, v in buckets.items():
        sizes["tracks"] += _write(d / "tracks" / f"a-{k}.json", v)
    if name == "sim":
        ships: dict[str, dict[str, Any]] = defaultdict(dict)
        for r in e.db.rows("SELECT DISTINCT mmsi FROM ship_positions"):
            m = int(r["mmsi"])
            tr = get(f"/api/track/ship/{m}", start=lo * 1000, end=hi * 1000)
            keep = _thin(tr["points"], 180_000, lambda p: bool(p["flag"]))
            ships[str(m)[-1]][str(m)] = {
                "label": tr["label"], "type": tr["type"],
                "p": [[p["ts"], round(p["lat"], 4), round(p["lon"], 4), p["sog"], p["flag"]] for p in keep],
            }
        for k, v in ships.items():
            sizes["tracks"] += _write(d / "tracks" / f"s-{k}.json", v)

    total = sum(sizes.values())
    print(f"[{name}] {inc['count']} incidents · {(last - first) // STEP_MS + 1} frames · "
          f"{total / 1e6:.1f} MB · {time.time() - t_start:.0f}s  " +
          " ".join(f"{k}={v / 1e6:.1f}" for k, v in sizes.items()), flush=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(ROOT / "frontend" / "public" / "demo"))
    ap.add_argument("--only", choices=["real", "sim", "latest"], default=None)
    ap.add_argument("--latest", type=Path, default=None,
                    help="A thinned parquet of the latest real day (from scripts/build_latest.py)")
    ap.add_argument("--latest-label", default="Real data · latest published day · 12:00–24:00 UTC (30 s sample)")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    shutil.copy(PACKAGE_DIR / "static_data" / "land.geojson", out / "land.geojson")
    if args.only in (None, "real"):
        export("real", real_engine(), out)
    if args.only in (None, "sim"):
        export("sim", sim_engine(), out)
    if args.latest and args.only in (None, "latest"):
        export("latest", replay_engine(args.latest, args.latest_label), out)


if __name__ == "__main__":
    main()
