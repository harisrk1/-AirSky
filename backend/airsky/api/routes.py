"""
REST + WebSocket routes.

Times in query parameters and responses are epoch MILLISECONDS (UTC), which is
what JavaScript's Date uses.  The UI formats them in Pakistan time.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, WebSocket, WebSocketDisconnect

from airsky import queries
from airsky.api.serialize import clean, incident_to_json, ms
from airsky.detect import jamming
from airsky.engine import Engine
from airsky.store.db import to_utc_naive

log = logging.getLogger("airsky.api")
router = APIRouter()


def engine(request: Request) -> Engine:
    return request.app.state.engine  # type: ignore[no-any-return]


def _window(e: Engine, start: float | None, end: float | None, default_s: float) -> tuple[float, float]:
    """Resolve (start, end) in epoch seconds from optional ms params."""
    end_s = end / 1000 if end else e.now()
    start_s = start / 1000 if start else end_s - default_s
    if start_s >= end_s:
        raise HTTPException(400, "start must be before end")
    if end_s - start_s > 8 * 86400:
        raise HTTPException(400, "window too long (max 8 days)")
    return start_s, end_s


# --------------------------------------------------------------------------- #
# Status
# --------------------------------------------------------------------------- #
@router.get("/api/status")
def status(request: Request) -> dict[str, Any]:
    """Mode, clock, data range, source health and processing progress."""
    return engine(request).status()


# --------------------------------------------------------------------------- #
# Aircraft
# --------------------------------------------------------------------------- #
@router.get("/api/aircraft")
def aircraft(
    request: Request,
    at: float | None = Query(None, description="epoch ms; default = now"),
    window: float = Query(300, ge=5, le=3600, description="seconds to look back for each aircraft's latest position"),
) -> dict[str, Any]:
    """Latest position of every aircraft seen in the `window` seconds before `at`."""
    e = engine(request)
    t = at / 1000 if at else e.now()
    out = queries.latest_aircraft(e.db, e.s, t, window)
    return {"at": t * 1000, "count": len(out), "aircraft": out}


@router.get("/api/ships")
def ships(
    request: Request,
    at: float | None = Query(None, description="epoch ms; default = now"),
    window: float = Query(1800, ge=60, le=6 * 3600, description="seconds to look back for each ship"),
) -> dict[str, Any]:
    """Latest position of every ship heard in the `window` seconds before `at` (AIS reports are sparse)."""
    e = engine(request)
    t = at / 1000 if at else e.now()
    out = queries.latest_ships(e.db, e.s, t, window, e.flagged_ships(t))
    return {"at": t * 1000, "count": len(out), "ships": out}


@router.get("/api/track/aircraft/{hex_id}")
def aircraft_track(
    request: Request, hex_id: str, start: float | None = None, end: float | None = None,
) -> dict[str, Any]:
    """One aircraft's track, with the moment its GPS went bad marked."""
    e = engine(request)
    s = e.s
    start_s, end_s = _window(e, start, end, 6 * 3600)
    rows = e.db.rows(
        """
        SELECT ts, lat, lon, alt_baro, alt_geom, gs, track, nic, nac_p, squawk, callsign, aircraft_type
        FROM aircraft_positions WHERE hex = $hex AND ts >= $start AND ts <= $end ORDER BY ts
        """,
        {"hex": hex_id.lower(), "start": to_utc_naive(start_s), "end": to_utc_naive(end_s)},
    )
    points, first_bad = [], None
    for r in rows:
        bad = ((r["nic"] is not None and r["nic"] < s.jam_nic_threshold)
               or (r["nac_p"] is not None and r["nac_p"] < s.jam_nacp_threshold))
        if bad and first_bad is None:
            first_bad = ms(r["ts"])
        points.append({
            "ts": ms(r["ts"]), "lat": r["lat"], "lon": r["lon"], "alt": clean(r["alt_baro"]),
            "alt_geom": clean(r["alt_geom"]), "gs": clean(r["gs"]), "nic": clean(r["nic"]),
            "nac_p": clean(r["nac_p"]), "squawk": r["squawk"] or "", "degraded": bool(bad),
        })
    last = rows[-1] if rows else {}
    callsign = (last.get("callsign") or "").strip()
    return {
        "kind": "aircraft", "id": hex_id.lower(), "label": callsign or hex_id.upper(), "hex": hex_id.lower(),
        "callsign": callsign, "type": last.get("aircraft_type") or "", "points": points, "first_degraded": first_bad,
    }


# --------------------------------------------------------------------------- #
# Jamming
# --------------------------------------------------------------------------- #
@router.get("/api/jamming")
def jamming_map(
    request: Request, start: float | None = None, end: float | None = None,
) -> dict[str, Any]:
    """H3 jamming cells for any time window (default: the last 15 minutes)."""
    e = engine(request)
    s = e.s
    start_s, end_s = _window(e, start, end, s.jam_window_minutes * 60)
    df = jamming.compute_cells(e.db, start_s, end_s, s)
    cells = [
        {"h3": r.h3_cell, "total": int(r.total_aircraft), "degraded": int(r.degraded_aircraft),
         "ratio": round(float(r.ratio), 3), "level": r.level}
        for r in df.itertuples(index=False)
    ]
    counts = {lvl: 0 for lvl in jamming.LEVELS}
    for c in cells:
        counts[c["level"]] += 1
    return {"start": start_s * 1000, "end": end_s * 1000, "resolution": s.h3_resolution, "counts": counts,
            "cells": cells}


@router.get("/api/coverage")
def coverage(request: Request, start: float | None = None, end: float | None = None) -> dict[str, Any]:
    """Where we can actually see: H3 cells with enough aircraft (air) and with AIS reports (sea)."""
    e = engine(request)
    s = e.s
    start_s, end_s = _window(e, start, end, 3600)
    params = {"start": to_utc_naive(start_s), "end": to_utc_naive(end_s)}
    air = e.db.rows(
        """SELECT h3_cell FROM aircraft_positions WHERE ts >= $start AND ts < $end AND NOT coalesce(on_ground, FALSE)
           GROUP BY h3_cell HAVING count(DISTINCT hex) >= $min""",
        {**params, "min": s.jam_min_aircraft},
    )
    sea = e.db.rows(
        """SELECT h3_cell, count(DISTINCT mmsi)::INTEGER AS ships FROM ship_positions
           WHERE ts >= $start AND ts < $end GROUP BY h3_cell""",
        params,
    )
    return {"start": start_s * 1000, "end": end_s * 1000, "air": [r["h3_cell"] for r in air],
            "sea": [{"h3": r["h3_cell"], "ships": r["ships"]} for r in sea]}


# --------------------------------------------------------------------------- #
# Incidents
# --------------------------------------------------------------------------- #
@router.get("/api/incidents")
def incidents(
    request: Request,
    start: float | None = None,
    end: float | None = None,
    types: str | None = Query(None, description="comma-separated incident types"),
    status: str | None = Query(None, pattern="^(open|closed)$"),
    limit: int = Query(300, ge=1, le=2000),
) -> dict[str, Any]:
    e = engine(request)
    start_s, end_s = _window(e, start, end, 7 * 86400)
    where = ["start_ts <= $end", "end_ts >= $start"]
    params: dict[str, Any] = {"start": to_utc_naive(start_s), "end": to_utc_naive(end_s), "limit": limit}
    if types:
        where.append("list_contains($types, type)")
        params["types"] = [t.strip() for t in types.split(",") if t.strip()]
    if status:
        where.append("status = $status")
        params["status"] = status
    rows = e.db.rows(
        f"SELECT * FROM incidents WHERE {' AND '.join(where)} ORDER BY start_ts DESC LIMIT $limit", params
    )
    return {"count": len(rows), "incidents": [incident_to_json(r) for r in rows]}


@router.get("/api/incidents/{incident_id}")
def incident_detail(request: Request, incident_id: str) -> dict[str, Any]:
    """One incident, plus the tracks of the aircraft / ships involved (for the mini map)."""
    e = engine(request)
    rows = e.db.rows("SELECT * FROM incidents WHERE id = ?", [incident_id])
    if not rows:
        raise HTTPException(404, "incident not found")
    inc = incident_to_json(rows[0])
    pad = 30 * 60
    t0, t1 = to_utc_naive(inc["start"] / 1000 - pad), to_utc_naive(inc["end"] / 1000 + pad)
    tracks: list[dict[str, Any]] = []
    air_ids = [str(x["id"]) for x in inc["entities"] if x.get("kind") == "aircraft"][:12]
    sea_ids = [int(x["id"]) for x in inc["entities"] if x.get("kind") == "ship"][:12]
    s = e.s
    if air_ids:
        for hex_id, pts in _group(e.db.rows(
            """SELECT hex AS id, ts, lat, lon, nic, nac_p FROM aircraft_positions
               WHERE list_contains($ids, hex) AND ts BETWEEN $t0 AND $t1 ORDER BY hex, ts""",
            {"ids": air_ids, "t0": t0, "t1": t1},
        )).items():
            tracks.append({"kind": "aircraft", "id": hex_id, "points": [
                [p["lon"], p["lat"], ms(p["ts"]),
                 int((p["nic"] is not None and p["nic"] < s.jam_nic_threshold)
                     or (p["nac_p"] is not None and p["nac_p"] < s.jam_nacp_threshold))]
                for p in pts]})
    if sea_ids:
        for mmsi, pts in _group(e.db.rows(
            """SELECT mmsi AS id, ts, lat, lon FROM ship_positions
               WHERE list_contains($ids, mmsi) AND ts BETWEEN $t0 AND $t1 ORDER BY mmsi, ts""",
            {"ids": sea_ids, "t0": t0, "t1": t1},
        )).items():
            tracks.append({"kind": "ship", "id": mmsi, "points": [[p["lon"], p["lat"], ms(p["ts"]), 0] for p in pts]})
    related = []
    if inc["related"]:
        related = [incident_to_json(r) for r in e.db.rows(
            "SELECT * FROM incidents WHERE list_contains(?, id)", [inc["related"]])]
    return {"incident": inc, "tracks": tracks, "related": related}


def _group(rows: list[dict[str, Any]]) -> dict[Any, list[dict[str, Any]]]:
    out: dict[Any, list[dict[str, Any]]] = {}
    for r in rows:
        out.setdefault(r["id"], []).append(r)
    # thin very long tracks so the response stays small
    return {k: v[:: max(1, len(v) // 400)] for k, v in out.items()}


# --------------------------------------------------------------------------- #
# Live push
# --------------------------------------------------------------------------- #
@router.websocket("/ws/live")
async def live(ws: WebSocket) -> None:
    """Pushes status, live snapshots and incident events to the browser."""
    e: Engine = ws.app.state.engine
    await ws.accept()
    q = e.subscribe()
    try:
        await ws.send_json({"type": "status", "status": e.status()})
        while True:
            try:
                msg = await asyncio.wait_for(q.get(), timeout=25)
            except TimeoutError:
                msg = {"type": "ping"}
            await ws.send_json(msg)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        e.unsubscribe(q)
        with contextlib.suppress(Exception):
            await ws.close()


# --------------------------------------------------------------------------- #
# Ships
# --------------------------------------------------------------------------- #
@router.get("/api/track/ship/{mmsi}")
def ship_track(request: Request, mmsi: int, start: float | None = None, end: float | None = None) -> dict[str, Any]:
    """One vessel's AIS track, with anomalous positions (impossible jumps / on land) flagged."""
    from airsky.detect.spoofing import flag_ship_track

    e = engine(request)
    start_s, end_s = _window(e, start, end, 12 * 3600)
    rows = e.db.rows(
        """SELECT ts, lat, lon, sog, cog, name, ship_type FROM ship_positions
           WHERE mmsi = $mmsi AND ts >= $start AND ts <= $end ORDER BY ts""",
        {"mmsi": mmsi, "start": to_utc_naive(start_s), "end": to_utc_naive(end_s)},
    )
    flags = flag_ship_track(rows, e.s)
    points = [
        {"ts": ms(r["ts"]), "lat": r["lat"], "lon": r["lon"], "sog": clean(r["sog"]), "flag": flags[i]}
        for i, r in enumerate(rows)
    ]
    last = rows[-1] if rows else {}
    return {"kind": "ship", "id": str(mmsi), "label": (last.get("name") or "").strip() or f"MMSI {mmsi}",
            "type": queries.ship_type_label(last.get("ship_type")), "points": points, "first_degraded": None}


# --------------------------------------------------------------------------- #
# Stats
# --------------------------------------------------------------------------- #
@router.get("/api/stats")
def stats(request: Request, start: float | None = None, end: float | None = None) -> dict[str, Any]:
    """Incident counts, most-jammed areas, and activity at featured ports and airports."""
    from airsky import stats as st

    e = engine(request)
    start_s, end_s = _window(e, start, end, 7 * 86400)
    return st.compute(e.db, e.s, start_s, end_s)


@router.get("/api/brief")
def weekly_brief(request: Request, end: float | None = None) -> dict[str, Any]:
    """The weekly intelligence-style brief for the 7 days ending at `end` (default: now / end of data)."""
    from airsky import brief

    e = engine(request)
    lo, _hi = e.data_range()
    end_s = end / 1000 if end else e.now()
    return brief.build(e.db, e.s, end_s, lo, e.s.mode)
