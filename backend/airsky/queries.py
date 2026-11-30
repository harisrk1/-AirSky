"""Read queries shared by the REST API and the WebSocket push loop."""

from __future__ import annotations

from typing import Any

from airsky.api.serialize import clean, ms
from airsky.config import Settings
from airsky.store.db import Database, to_utc_naive

# AIS ship type codes → readable labels (ITU-R M.1371)
SHIP_TYPES: list[tuple[range, str]] = [
    (range(20, 30), "Wing in ground"), (range(30, 31), "Fishing"), (range(31, 33), "Towing"),
    (range(33, 34), "Dredging"), (range(34, 35), "Diving"), (range(35, 36), "Military"),
    (range(36, 37), "Sailing"), (range(37, 38), "Pleasure craft"), (range(40, 50), "High-speed craft"),
    (range(50, 51), "Pilot"), (range(51, 52), "Search & rescue"), (range(52, 53), "Tug"),
    (range(53, 54), "Port tender"), (range(55, 56), "Law enforcement"), (range(58, 59), "Medical"),
    (range(60, 70), "Passenger"), (range(70, 80), "Cargo"), (range(80, 90), "Tanker"), (range(90, 100), "Other"),
]


def ship_type_label(code: int | None) -> str:
    if code is None:
        return "Unknown"
    for r, label in SHIP_TYPES:
        if code in r:
            return label
    return "Unknown"


def latest_aircraft(db: Database, s: Settings, t: float, window: float) -> list[dict[str, Any]]:
    rows = db.rows(
        """
        SELECT hex, callsign, aircraft_type, lat, lon, alt_baro, alt_geom, gs, track, nic, nac_p, squawk,
               on_ground, src_type, source, ts
        FROM aircraft_positions
        WHERE ts > $start AND ts <= $end
        QUALIFY row_number() OVER (PARTITION BY hex ORDER BY ts DESC) = 1
        """,
        {"start": to_utc_naive(t - window), "end": to_utc_naive(t)},
    )
    out = []
    for r in rows:
        nic, nacp = r["nic"], r["nac_p"]
        degraded = (nic is not None and nic < s.jam_nic_threshold) or (nacp is not None and nacp < s.jam_nacp_threshold)
        out.append({
            "hex": r["hex"], "callsign": (r["callsign"] or "").strip(), "type": r["aircraft_type"] or "",
            "lat": r["lat"], "lon": r["lon"], "alt": clean(r["alt_baro"]), "alt_geom": clean(r["alt_geom"]),
            "gs": clean(r["gs"]), "track": clean(r["track"]), "nic": clean(nic), "nac_p": clean(nacp),
            "squawk": r["squawk"] or "", "ground": bool(r["on_ground"]), "degraded": bool(degraded),
            "emergency": (r["squawk"] or "") in s.emergency_squawks, "ts": ms(r["ts"]), "source": r["source"],
        })
    return out


def latest_ships(db: Database, s: Settings, t: float, window: float,
                 flagged: dict[int, str] | None = None) -> list[dict[str, Any]]:
    rows = db.rows(
        """
        SELECT mmsi, name, ship_type, lat, lon, sog, cog, heading, ts, source
        FROM ship_positions
        WHERE ts > $start AND ts <= $end
        QUALIFY row_number() OVER (PARTITION BY mmsi ORDER BY ts DESC) = 1
        """,
        {"start": to_utc_naive(t - window), "end": to_utc_naive(t)},
    )
    flagged = flagged or {}
    return [
        {
            "mmsi": int(r["mmsi"]), "name": (r["name"] or "").strip() or f"MMSI {r['mmsi']}",
            "ship_type": clean(r["ship_type"]), "type_label": ship_type_label(clean(r["ship_type"])),
            "lat": r["lat"], "lon": r["lon"], "sog": clean(r["sog"]), "cog": clean(r["cog"]),
            "heading": clean(r["heading"]), "ts": ms(r["ts"]), "source": r["source"],
            "flagged": flagged.get(int(r["mmsi"])),
        }
        for r in rows
    ]
