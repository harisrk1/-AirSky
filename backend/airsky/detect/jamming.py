"""
6.1 GPS jamming from aircraft GPS-quality reports.

How it works
------------
1. Every ADS-B position carries NIC and NACp — the aircraft's own statement of
   how trustworthy its GPS position is.
2. Positions are grouped into H3 hexagons (resolution 4, ~22 km edge) over a
   time window (15 min live, any range for the map).
3. Each aircraft is counted ONCE per cell per window.  It is "degraded" in that
   cell when at least `jam_aircraft_degraded_share` of its reports there had
   NIC < 7 or NACp < 8.
4. ratio = degraded / total.  Levels: <2 % none · 2–10 % low · 10–30 % medium ·
   >30 % high.  Cells with fewer than 3 aircraft are `no_data` — we never claim
   an area is clean when we simply could not see it.

The `JammingTracker` turns window-by-window cell levels into incidents: touching
medium/high cells are grouped into one "interference area" that opens when it
first appears and closes after it has been quiet for a couple of windows.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING

import h3
import numpy as np
import pandas as pd

from airsky.config import Settings
from airsky.geo import h3_components, h3_neighbourhood
from airsky.store.db import JAM_COLS, Database, to_utc_naive

if TYPE_CHECKING:
    from airsky.incidents import IncidentManager

LEVELS = ("none", "low", "medium", "high", "no_data")


def level_for(ratio: float, total: int, s: Settings) -> str:
    """Classify one cell (pure function — used by tests and the SQL below)."""
    if total < s.jam_min_aircraft:
        return "no_data"
    if ratio >= s.jam_level_high:
        return "high"
    if ratio >= s.jam_level_medium:
        return "medium"
    if ratio >= s.jam_level_low:
        return "low"
    return "none"


def compute_cells(db: Database, start: float, end: float, s: Settings) -> pd.DataFrame:
    """
    Jamming cells for the window [start, end) (epoch seconds).

    Returns columns: h3_cell, total_aircraft, degraded_aircraft, ratio, level
    """
    sql = """
        WITH per_aircraft AS (
            SELECT h3_cell, hex,
                   avg(CASE WHEN nic < $nic OR nac_p < $nacp THEN 1.0 ELSE 0.0 END) AS bad_share
            FROM aircraft_positions
            WHERE ts >= $start AND ts < $end
              AND src_type = 'adsb_icao'           -- only real ADS-B (not MLAT / TIS-B / ground vehicles)
              AND NOT coalesce(on_ground, FALSE)
              AND nic IS NOT NULL AND nac_p IS NOT NULL
            GROUP BY h3_cell, hex
        )
        SELECT h3_cell,
               count(*)::INTEGER                                              AS total_aircraft,
               sum(CASE WHEN bad_share >= $share THEN 1 ELSE 0 END)::INTEGER  AS degraded_aircraft
        FROM per_aircraft
        GROUP BY h3_cell
    """
    df = db.df(sql, {
        "nic": s.jam_nic_threshold, "nacp": s.jam_nacp_threshold, "share": s.jam_aircraft_degraded_share,
        "start": to_utc_naive(start), "end": to_utc_naive(end),
    })
    return classify(df, s)


def classify(df: pd.DataFrame, s: Settings) -> pd.DataFrame:
    """Add `ratio` and `level` columns to a (h3_cell, total_aircraft, degraded_aircraft) frame."""
    if df.empty:
        return pd.DataFrame(columns=["h3_cell", "total_aircraft", "degraded_aircraft", "ratio", "level"])
    df = df.copy()
    total = df["total_aircraft"].to_numpy(dtype=float)
    deg = df["degraded_aircraft"].to_numpy(dtype=float)
    ratio = np.divide(deg, total, out=np.zeros_like(deg), where=total > 0)
    df["ratio"] = ratio
    levels = np.select(
        [total < s.jam_min_aircraft, ratio >= s.jam_level_high, ratio >= s.jam_level_medium, ratio >= s.jam_level_low],
        ["no_data", "high", "medium", "low"],
        default="none",
    )
    df["level"] = levels
    return df


def store_window(db: Database, cells: pd.DataFrame, start: float, end: float) -> None:
    """Persist one window of cells into `jamming_cells` (skips empty windows)."""
    if cells.empty:
        return
    out = cells.copy()
    out["window_start"] = to_utc_naive(start)
    out["window_end"] = to_utc_naive(end)
    db.insert_df("jamming_cells", out, JAM_COLS)


# --------------------------------------------------------------------------- #
# Incident tracking
# --------------------------------------------------------------------------- #
@dataclass
class JamArea:
    """One contiguous patch of medium/high cells, as seen in the latest window."""

    cells: set[str]
    total: int
    degraded: int
    level: str
    lat: float
    lon: float
    cell_stats: dict[str, tuple[int, int]] = field(default_factory=dict)

    @property
    def ratio(self) -> float:
        return self.degraded / self.total if self.total else 0.0


def hot_areas(cells: pd.DataFrame) -> list[JamArea]:
    """Group touching medium/high cells into areas."""
    hot = cells[cells["level"].isin(["medium", "high"])]
    if hot.empty:
        return []
    by_cell = {r.h3_cell: r for r in hot.itertuples(index=False)}
    areas = []
    for group in h3_components(by_cell.keys()):
        comp = sorted(group)  # fixed order: the weighted centre is then bit-for-bit repeatable
        rows = [by_cell[c] for c in comp]
        total = int(sum(r.total_aircraft for r in rows))
        degraded = int(sum(r.degraded_aircraft for r in rows))
        # centre weighted by number of degraded aircraft
        pts = np.array([h3.cell_to_latlng(c) for c in comp])
        w = np.array([max(1, r.degraded_aircraft) for r in rows], dtype=float)
        lat, lon = (pts * w[:, None]).sum(axis=0) / w.sum()
        level = "high" if any(r.level == "high" for r in rows) else "medium"
        areas.append(JamArea(set(group), total, degraded, level, float(lat), float(lon),
                             {r.h3_cell: (int(r.total_aircraft), int(r.degraded_aircraft)) for r in rows}))
    return areas


def match_area(area: JamArea, candidates: dict[str, set[str]]) -> str | None:
    """Return the key of the open incident whose cells touch this area (or None)."""
    ring = h3_neighbourhood(area.cells, 2)  # tolerate a one-cell gap between windows
    best, best_overlap = None, 0
    for key, cells in candidates.items():
        overlap = len(ring & cells)
        if overlap > best_overlap:
            best, best_overlap = key, overlap
    return best


def area_counts(db: Database, cells: set[str], start: float, end: float, s: Settings) -> tuple[int, int]:
    """(unique aircraft, unique degraded aircraft) over a whole area — a plane crossing several
    cells is counted once here, unlike the per-cell map counts."""
    r = db.rows(
        """
        WITH per AS (
            SELECT hex, avg(CASE WHEN nic < $nic OR nac_p < $nacp THEN 1.0 ELSE 0.0 END) AS bad
            FROM aircraft_positions
            WHERE ts >= $start AND ts < $end AND src_type = 'adsb_icao' AND NOT coalesce(on_ground, FALSE)
              AND nic IS NOT NULL AND nac_p IS NOT NULL AND list_contains($cells, h3_cell)
            GROUP BY hex)
        SELECT count(*) AS total, count(*) FILTER (WHERE bad >= $share) AS degraded FROM per
        """,
        {"start": to_utc_naive(start), "end": to_utc_naive(end), "cells": sorted(cells),
         "nic": s.jam_nic_threshold, "nacp": s.jam_nacp_threshold, "share": s.jam_aircraft_degraded_share},
    )[0]
    return int(r["total"] or 0), int(r["degraded"] or 0)


def degraded_aircraft(db: Database, cells: set[str], start: float, end: float, s: Settings,
                      limit: int = 30) -> list[dict[str, object]]:
    """The aircraft that were degraded inside `cells` during the window (for incident cards)."""
    if not cells:
        return []
    rows = db.rows(
        """
        SELECT hex, any_value(callsign) AS callsign, any_value(aircraft_type) AS aircraft_type,
               min(nic) AS min_nic, min(nac_p) AS min_nacp,
               min(ts) AS first_ts
        FROM aircraft_positions
        WHERE ts >= $start AND ts < $end AND src_type = 'adsb_icao' AND NOT coalesce(on_ground, FALSE)
          AND list_contains($cells, h3_cell)
        GROUP BY hex
        HAVING avg(CASE WHEN nic < $nic OR nac_p < $nacp THEN 1.0 ELSE 0.0 END) >= $share
        ORDER BY first_ts
        LIMIT $limit
        """,
        {"start": to_utc_naive(start), "end": to_utc_naive(end), "cells": sorted(cells),
         "nic": s.jam_nic_threshold, "nacp": s.jam_nacp_threshold, "share": s.jam_aircraft_degraded_share,
         "limit": limit},
    )
    return [
        {"kind": "aircraft", "id": r["hex"], "label": (r["callsign"] or r["hex"]).strip(),
         "type": r["aircraft_type"], "min_nic": r["min_nic"], "min_nacp": r["min_nacp"]}
        for r in rows
    ]


class JammingTracker:
    """Turns successive windows of cells into open/closed jamming incidents."""

    def __init__(self, manager: IncidentManager, s: Settings) -> None:
        self.m = manager
        self.s = s
        self.misses: dict[str, int] = {}

    def update(self, db: Database, cells: pd.DataFrame, start: float, end: float) -> None:
        from airsky.incidents import Observation

        areas = []
        for a in hot_areas(cells):
            a.total, a.degraded = area_counts(db, a.cells, start, end, self.s)  # unique aircraft
            if a.degraded >= self.s.jam_incident_keep_degraded:
                areas.append(a)
        open_incs = {i.key: set(i.details.get("current_cells", i.cells)) for i in self.m.open_of_type("jamming")}
        matched: set[str] = set()
        for area in sorted(areas, key=lambda a: (-a.degraded, min(a.cells))):
            candidates = {k: v for k, v in open_incs.items() if k not in matched}
            key = match_area(area, candidates)
            if key is None:
                # Did an incident in the same place close less than 30 minutes ago? Re-open it.
                recent = {i.key: set(i.details.get("current_cells", i.cells))
                          for i in self.m.recent_of_type("jamming", since=end - 30 * 60)
                          if i.status == "closed" and i.key not in matched}
                key = match_area(area, recent)
                if key is not None:
                    inc = next(i for i in self.m.recent.values() if i.key == key)
                    self.m.reopen(inc)
            if key is None:
                if area.degraded < self.s.jam_incident_min_degraded:
                    continue  # visible on the map, but not enough evidence for an alert
                key = f"jamming:{min(area.cells)}:{int(start)}"
            matched.add(key)
            existing = self.m.open.get(key)
            windows = int(existing.details.get("windows", 0)) + 1 if existing else 1
            top_deg = int(existing.details.get("top_degraded", -1)) if existing else -1
            top = (area.total, area.degraded) if area.degraded > top_deg else (
                int(existing.details["top_total"]), top_deg) if existing else (area.total, area.degraded)
            ratio = area.ratio
            conf = (0.3 + 0.4 * min(ratio / 0.5, 1.0) + 0.2 * min(area.degraded / 10, 1.0)
                    + 0.1 * min(windows / 4, 1.0))
            reasons = [
                f"{area.degraded} of {area.total} aircraft reported degraded GPS ({ratio:.0%})",
                (f"{len(area.cells)} adjacent map cell{'s' if len(area.cells) != 1 else ''} at "
                f"{area.level} level"),
                f"Degraded = NIC < {self.s.jam_nic_threshold} or NACp < {self.s.jam_nacp_threshold}",
            ]
            if existing is not None and end - existing.start_ts >= 30 * 60:
                from airsky.incidents import fmt_duration

                reasons.append(f"Persisting for {fmt_duration(end - existing.start_ts)}")
            obs = Observation(
                type="jamming", key=key, ts=end, start_ts=start, lat=area.lat, lon=area.lon,
                confidence=min(conf, 0.97), reasons=reasons,
                entities=degraded_aircraft(db, area.cells, start, end, self.s),
                details={
                    "level": area.level, "last_ratio": round(ratio, 3), "max_cells": len(area.cells),
                    "current_cells": sorted(area.cells), "top_total": top[0], "top_degraded": top[1],
                    "windows": 1, "cell_stats": area.cell_stats,
                },
                cells=sorted(area.cells),
            )
            self.m.observe(obs, end)
            self.misses[key] = 0
        for key in set(open_incs) - matched:
            self.misses[key] = self.misses.get(key, 0) + 1
            if self.misses[key] >= self.s.jam_close_after_windows:
                self.m.close_key(key, end)
                self.misses.pop(key, None)
