"""Statistics for the stats panel and the weekly brief."""

from __future__ import annotations

import math
from typing import Any

import h3

from airsky import places
from airsky.config import Settings
from airsky.store.db import Database, to_utc_naive


def incident_counts(db: Database, start: float, end: float) -> dict[str, int]:
    rows = db.rows(
        "SELECT type, count(*) AS n FROM incidents WHERE start_ts <= $end AND end_ts >= $start GROUP BY type",
        {"start": to_utc_naive(start), "end": to_utc_naive(end)},
    )
    return {r["type"]: int(r["n"]) for r in rows}


def hotspots(db: Database, start: float, end: float, limit: int = 8) -> list[dict[str, Any]]:
    """Most-jammed places: medium/high cells, merged by nearby named place."""
    rows = db.rows(
        """
        SELECT h3_cell, sum(degraded_aircraft)::INTEGER AS deg, count(*)::INTEGER AS windows, max(ratio) AS peak
        FROM jamming_cells
        WHERE window_end > $start AND window_end <= $end AND level IN ('medium', 'high')
        GROUP BY h3_cell ORDER BY deg DESC, h3_cell LIMIT 200
        """,
        {"start": to_utc_naive(start), "end": to_utc_naive(end)},
    )
    groups: dict[str, dict[str, Any]] = {}
    for r in rows:
        lat, lon = h3.cell_to_latlng(r["h3_cell"])
        place, dist, _ = places.nearest_place(lat, lon)
        area = places.short_area(lat, lon)
        name = f"{area} · near {place}" if dist < 150 else area
        g = groups.setdefault(name, {"h3": r["h3_cell"], "name": name, "lat": lat, "lon": lon,
                                     "degraded_aircraft": 0, "windows": 0, "peak_ratio": 0.0, "cells": 0})
        g["degraded_aircraft"] += int(r["deg"])
        g["windows"] += int(r["windows"])
        g["peak_ratio"] = max(g["peak_ratio"], float(r["peak"]))
        g["cells"] += 1
    return sorted(groups.values(), key=lambda g: -g["degraded_aircraft"])[:limit]


def _bucket_s(start: float, end: float) -> int:
    span = end - start
    return 3600 if span <= 2 * 86400 else 6 * 3600


def port_activity(db: Database, s: Settings, start: float, end: float) -> list[dict[str, Any]]:
    bucket = _bucket_s(start, end)
    out = []
    for p in places.ports():
        if not p.featured:
            continue
        r_deg = (p.anchorage_radius_km / 111.0) ** 2
        k = math.cos(math.radians(p.lat)) ** 2
        rows = db.rows(
            """
            SELECT (epoch(ts)::BIGINT // $b) * $b AS t, count(DISTINCT mmsi)::INTEGER AS n
            FROM ship_positions
            WHERE ts >= $start AND ts < $end
              AND (lat - $plat) * (lat - $plat) + $k * (lon - $plon) * (lon - $plon) < $r
            GROUP BY 1 ORDER BY 1
            """,
            {"b": bucket, "start": to_utc_naive(start), "end": to_utc_naive(end), "plat": p.lat, "plon": p.lon,
             "k": k, "r": r_deg},
        )
        total = db.scalar(
            """SELECT count(DISTINCT mmsi) FROM ship_positions WHERE ts >= $start AND ts < $end
               AND (lat - $plat) * (lat - $plat) + $k * (lon - $plon) * (lon - $plon) < $r""",
            {"start": to_utc_naive(start), "end": to_utc_naive(end), "plat": p.lat, "plon": p.lon, "k": k, "r": r_deg},
        )
        out.append({"id": p.name, "name": p.name, "kind": "port", "total": int(total or 0),
                    "series": [{"t": int(r["t"]) * 1000, "count": int(r["n"])} for r in rows]})
    return sorted(out, key=lambda a: -a["total"])


def airport_activity(db: Database, s: Settings, start: float, end: float) -> list[dict[str, Any]]:
    bucket = _bucket_s(start, end)
    wanted = places.featured_airport_idents()
    out = []
    for a in places.airports():
        if a.ident not in wanted:
            continue
        r_deg = (30 / 111.0) ** 2
        k = math.cos(math.radians(a.lat)) ** 2
        params = {"b": bucket, "start": to_utc_naive(start), "end": to_utc_naive(end), "alat": a.lat, "alon": a.lon,
                  "k": k, "r": r_deg}
        cond = """ts >= $start AND ts < $end AND (coalesce(on_ground, FALSE) OR alt_baro < 10000)
                  AND (lat - $alat) * (lat - $alat) + $k * (lon - $alon) * (lon - $alon) < $r"""
        rows = db.rows(f"SELECT (epoch(ts)::BIGINT // $b) * $b AS t, count(DISTINCT hex)::INTEGER AS n "
                       f"FROM aircraft_positions WHERE {cond} GROUP BY 1 ORDER BY 1", params)
        total = db.scalar(f"SELECT count(DISTINCT hex) FROM aircraft_positions WHERE {cond}",
                          {k2: v for k2, v in params.items() if k2 != "b"})
        label = {"OPKC": "Karachi", "OPLA": "Lahore", "OPIS": "Islamabad", "OPGD": "Gwadar", "OMDB": "Dubai",
                 "OOMS": "Muscat", "VABB": "Mumbai", "OTHH": "Doha"}.get(a.ident, a.municipality or a.ident)
        out.append({"id": a.ident, "name": f"{label} ({a.iata or a.ident})", "kind": "airport", "total": int(total or 0),
                    "series": [{"t": int(r["t"]) * 1000, "count": int(r["n"])} for r in rows]})
    return sorted(out, key=lambda a: -a["total"])


def compute(db: Database, s: Settings, start: float, end: float) -> dict[str, Any]:
    active = db.scalar(
        "SELECT count(*) FROM incidents WHERE start_ts <= $end AND end_ts >= $end_minus",
        {"end": to_utc_naive(end), "end_minus": to_utc_naive(end - 60)},
    )
    return {
        "start": start * 1000,
        "end": end * 1000,
        "incidents_by_type": incident_counts(db, start, end),
        "active": int(active or 0),
        "hotspots": hotspots(db, start, end),
        "ports": port_activity(db, s, start, end),
        "airports": airport_activity(db, s, start, end),
    }
