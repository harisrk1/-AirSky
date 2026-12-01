"""
6.5 Dark ships — vessels that stop broadcasting AIS where they should be heard.

A ship is flagged when ALL of these are true:
  1. it was reporting regularly (≥ `dark_min_prior_reports` reports in the
     `dark_history_hours` before going quiet),
  2. it has now been silent for more than `dark_silence_hours`,
  3. it did not go quiet inside a port,
  4. coverage was good: other ships kept being received near its last position
     AND near where it would be now if it had kept going (dead reckoning).

Rule 4 is what separates a ship switching its transponder off from a ship that
simply sailed out of receiver range — the latter is a coverage gap, not
suspicious, and is NOT flagged.
"""

from __future__ import annotations

import itertools
from datetime import UTC
from typing import Any

import h3

from airsky import places
from airsky.config import Settings
from airsky.geo import KM_PER_NM, destination, h3_neighbourhood, haversine_km
from airsky.incidents import IncidentManager, Observation
from airsky.store.db import Database, to_utc_naive


def _epoch(d: Any) -> float:
    return d.replace(tzinfo=UTC).timestamp()


def _others_near(db: Database, cells: set[str], mmsi: int, start: float, end: float) -> int:
    return int(db.scalar(
        """SELECT count(DISTINCT mmsi) FROM ship_positions
           WHERE ts > $start AND ts <= $end AND mmsi <> $mmsi AND list_contains($cells, h3_cell)""",
        {"start": to_utc_naive(start), "end": to_utc_naive(end), "mmsi": mmsi, "cells": sorted(cells)},
    ) or 0)


def detect(db: Database, s: Settings, t: float, manager: IncidentManager) -> list[Observation]:
    obs: list[Observation] = []
    silence = s.dark_silence_hours * 3600

    # --- ships that came back: close their open dark-ship incident --------------------------------
    for inc in manager.open_of_type("dark_ship"):
        mmsi = int(inc.details["mmsi"])
        back = db.rows(
            """SELECT ts, lat, lon FROM ship_positions WHERE mmsi = $mmsi AND ts > $since AND ts <= $t
               ORDER BY ts LIMIT 1""",
            {"mmsi": mmsi, "since": to_utc_naive(inc.start_ts + 1), "t": to_utc_naive(t)},
        )
        if back:
            r = back[0]
            rt = _epoch(r["ts"])
            km = haversine_km(inc.details["last_lat"], inc.details["last_lon"], r["lat"], r["lon"])
            obs.append(Observation(
                type="dark_ship", key=inc.key, ts=rt, lat=inc.lat, lon=inc.lon, confidence=inc.confidence,
                reasons=[*inc.reasons[:4], f"Reappeared {km:,.0f} km away after {(rt - inc.start_ts) / 3600:.1f} h"],
                details={"reappeared": True, "reappeared_ts": rt, "reappear_km": round(km, 1),
                         "reappear_lat": r["lat"], "reappear_lon": r["lon"], "silent_s": rt - inc.start_ts},
                close=True,
            ))

    # --- ships that went quiet --------------------------------------------------------------------
    rows = db.rows(
        """
        SELECT mmsi, arg_max(name, ts) AS name, arg_max(lat, ts) AS lat, arg_max(lon, ts) AS lon,
               arg_max(sog, ts) AS sog, arg_max(cog, ts) AS cog, arg_max(h3_cell, ts) AS cell,
               arg_max(ship_type, ts) AS ship_type, max(ts) AS last_ts
        FROM ship_positions
        WHERE ts > $from AND ts <= $t
        GROUP BY mmsi
        HAVING max(ts) < $quiet
        """,
        {"from": to_utc_naive(t - 24 * 3600), "t": to_utc_naive(t), "quiet": to_utc_naive(t - silence)},
    )
    for r in rows:
        last_ts = _epoch(r["last_ts"])
        key = f"dark_ship:{r['mmsi']}:{int(last_ts)}"
        mmsi = int(r["mmsi"])
        lat, lon = float(r["lat"]), float(r["lon"])
        if s.dark_ignore_in_port and places.in_port(lat, lon, extra_km=2.0):
            continue
        prior = int(db.scalar(
            "SELECT count(*) FROM ship_positions WHERE mmsi = $m AND ts >= $a AND ts <= $b",
            {"m": mmsi, "a": to_utc_naive(last_ts - s.dark_history_hours * 3600), "b": r["last_ts"]},
        ) or 0)
        if prior < s.dark_min_prior_reports:
            continue
        # Steady reporting right up to the moment it went quiet?  Compare the last hour with the
        # ship's own normal reporting rate (median interval over the history window).
        times = [_epoch(x["ts"]) for x in db.rows(
            "SELECT ts FROM ship_positions WHERE mmsi = $m AND ts >= $a AND ts <= $b ORDER BY ts",
            {"m": mmsi, "a": to_utc_naive(last_ts - s.dark_history_hours * 3600), "b": r["last_ts"]},
        )]
        gaps = sorted(b - a for a, b in itertools.pairwise(times))
        if len(gaps) < 3 or times[0] > last_ts - 3600:
            continue  # not heard for long enough to call it "regular"
        typical = float(gaps[len(gaps) // 2])
        if typical > s.dark_max_typical_interval_s:
            continue  # only ever heard occasionally → edge of coverage
        nominal = max(float(gaps[len(gaps) // 10]), 30.0)  # its best (normal) reporting interval
        last_hour = [b - a for a, b in itertools.pairwise(times) if b >= last_ts - 3600]
        received = len(last_hour) + 1
        last_half_hour = sum(1 for x in times if x >= last_ts - 1800)
        if (received < 0.5 * 3600 / nominal or last_half_hour < 0.6 * 1800 / nominal
                or max(last_hour or [0]) > s.dark_max_prior_gap_minutes * 60):
            continue  # reception was already fading → most likely sailed out of range (coverage gap)
        here = h3_neighbourhood([r["cell"]], s.dark_coverage_ring)
        near_last = _others_near(db, here, mmsi, last_ts, t)
        if near_last < s.dark_coverage_min_ships:
            continue  # nobody else heard there either → coverage gap, not a dark ship
        # where would it be now if it had carried on? (capped at 3 h of travel)
        sog = float(r["sog"] or 0.0)
        travel_km = min(t - last_ts, 3 * 3600) / 3600 * sog * KM_PER_NM
        plat, plon = destination(lat, lon, float(r["cog"] or 0.0), travel_km) if sog >= 1 else (lat, lon)
        there = h3_neighbourhood([h3.latlng_to_cell(plat, plon, s.h3_resolution)], s.dark_coverage_ring)
        near_proj = _others_near(db, there, mmsi, t - 6 * 3600, t)
        if near_proj < 1:
            continue  # it would have sailed somewhere nobody is ever heard → not suspicious
        silent_h = (t - last_ts) / 3600
        conf = min(0.9, 0.45 + 0.08 * (silent_h - s.dark_silence_hours) + 0.03 * min(near_last, 8)
                   + (0.05 if prior >= 2 * s.dark_min_prior_reports else 0))
        name = (r["name"] or "").strip() or f"MMSI {mmsi}"
        obs.append(Observation(
            type="dark_ship", key=key, ts=t, start_ts=last_ts, lat=lat, lon=lon, confidence=conf,
            reasons=[
                f"Silent for {silent_h:.1f} h (threshold {s.dark_silence_hours:g} h)",
                f"Was reporting regularly: {prior} reports in the {s.dark_history_hours:g} h before",
                f"{near_last} other ships were still received nearby during the silence",
                f"Reported steadily (no gap > {s.dark_max_prior_gap_minutes:g} min) right up to going silent",
                "Its dead-reckoned position is also inside AIS coverage",
            ],
            entities=[{"kind": "ship", "id": mmsi, "label": name}],
            details={"mmsi": mmsi, "name": name, "silent_s": t - last_ts, "nearby_ships": near_last,
                     "last_lat": lat, "last_lon": lon, "last_sog": sog, "projected_lat": plat, "projected_lon": plon,
                     "ship_type": r["ship_type"]},
        ))
    return obs
