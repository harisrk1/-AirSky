"""
Weekly brief: an intelligence-style summary of the last 7 days.

Everything is computed from the database and written with templates (no AI),
so every sentence can be traced back to a number.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta, timezone
from typing import Any

from airsky import stats
from airsky.api.serialize import incident_to_json
from airsky.config import Settings
from airsky.incidents import TYPE_LABEL, fmt_duration
from airsky.store.db import Database, to_utc_naive


def _local_day(ts: float, s: Settings) -> str:
    return datetime.fromtimestamp(ts, tz=timezone(timedelta(hours=s.display_tz_offset_hours))).strftime("%Y-%m-%d")


def _fmt_date(ts: float, s: Settings) -> str:
    return datetime.fromtimestamp(ts, tz=timezone(timedelta(hours=s.display_tz_offset_hours))).strftime("%d %b %Y")


def build(db: Database, s: Settings, end: float, data_start: float | None, mode: str) -> dict[str, Any]:
    start = end - 7 * 86400
    covered_from = max(start, data_start or start)
    p = {"start": to_utc_naive(start), "end": to_utc_naive(end)}

    counts = stats.incident_counts(db, start, end)
    hotspots = stats.hotspots(db, start, end, limit=6)
    observed = db.rows(
        """SELECT (SELECT count(DISTINCT hex) FROM aircraft_positions WHERE ts >= $start AND ts < $end) AS aircraft,
                  (SELECT count(*) FROM aircraft_positions WHERE ts >= $start AND ts < $end) AS air_reports,
                  (SELECT count(DISTINCT mmsi) FROM ship_positions WHERE ts >= $start AND ts < $end) AS ships,
                  (SELECT count(*) FROM ship_positions WHERE ts >= $start AND ts < $end) AS ship_reports""",
        p,
    )[0]

    # incidents per local day and type
    daily_rows = db.rows(
        "SELECT type, epoch(start_ts) AS t FROM incidents WHERE start_ts <= $end AND end_ts >= $start", p
    )
    days: dict[str, dict[str, int]] = {}
    d = covered_from
    while d < end:
        days.setdefault(_local_day(d, s), {})
        d += 86400
    for r in daily_rows:
        day = _local_day(max(float(r["t"]), start), s)
        days.setdefault(day, {})
        days[day][r["type"]] = days[day].get(r["type"], 0) + 1
    # GPS-degraded aircraft sightings per day (sum over medium/high cells)
    jam_daily = {
        _local_day(float(r["t"]), s): int(r["n"])
        for r in db.rows(
            """SELECT min(epoch(window_end)) AS t, sum(degraded_aircraft)::INTEGER AS n FROM jamming_cells
               WHERE window_end > $start AND window_end <= $end AND level IN ('medium', 'high')
               GROUP BY CAST(window_end + INTERVAL 5 HOUR AS DATE)""",
            p,
        )
    }
    daily = [{"day": k, **v, "degraded_sightings": jam_daily.get(k, 0)} for k, v in sorted(days.items())]

    notable_rows = db.rows(
        """SELECT * FROM incidents WHERE start_ts <= $end AND end_ts >= $start
           ORDER BY (type = 'cross_domain') DESC, (type = 'emergency') DESC, confidence DESC,
                    (epoch(end_ts) - epoch(start_ts)) DESC, start_ts, id
           LIMIT 10""",
        p,
    )
    notable = [incident_to_json(r) for r in notable_rows]
    cross = [n for n in notable if n["type"] == "cross_domain"]

    # longest interference episode
    longest = db.rows(
        """SELECT title, epoch(start_ts) AS a, epoch(end_ts) AS b FROM incidents
           WHERE type = 'jamming' AND start_ts <= $end AND end_ts >= $start
           ORDER BY (epoch(end_ts) - epoch(start_ts)) DESC LIMIT 1""",
        p,
    )

    findings: list[str] = []
    n_jam = counts.get("jamming", 0)
    if n_jam:
        jam_days = sum(1 for x in daily if x.get("jamming"))
        text = f"GPS interference was detected {n_jam} time{'s' if n_jam != 1 else ''} on {jam_days} of {len(daily)} day(s)."
        if hotspots:
            h = hotspots[0]
            text += (f" The most affected area was {h['name']}, with {h['degraded_aircraft']:,} degraded-aircraft "
                     f"sightings and up to {h['peak_ratio']:.0%} of aircraft affected at once.")
        if longest:
            text += f" The longest single episode lasted {fmt_duration(longest[0]['b'] - longest[0]['a'])}."
        findings.append(text)
    else:
        findings.append("No GPS interference met the alert threshold this week (hatched map areas were not observed).")
    if counts.get("cross_domain"):
        c = cross[0] if cross else None
        findings.append(
            f"{counts['cross_domain']} interference event{'s were' if counts['cross_domain'] != 1 else ' was'} "
            "confirmed by BOTH aircraft and ships — the strongest evidence AIRSKY produces."
            + (f" Most significant: {c['title'].split(' — ')[-1]} ({c['confidence']:.0%} confidence)." if c else "")
        )
    sea_bits = []
    for t, word in (("spoof_sea", "ship spoofing incident"), ("dark_ship", "dark ship"), ("rendezvous", "at-sea rendezvous")):
        if counts.get(t):
            sea_bits.append(f"{counts[t]} {word}{'s' if counts[t] != 1 else ''}")
    if mode == "replay" or (mode == "live" and not s.aisstream_api_key):
        findings.append("At sea: no real AIS data in this period (ships shown on the map are simulated), so "
                        "maritime detections are switched off.")
    else:
        findings.append(
            "At sea: " + (", ".join(sea_bits) + "." if sea_bits else "no maritime anomalies were detected.")
            + " Offshore AIS coverage is limited to ~40 nm from coastal receivers, so the open ocean is largely "
            "unobserved."
        )
    if counts.get("spoof_air"):
        findings.append(f"{counts['spoof_air']} aircraft spoofing incident(s): reported positions jumped impossibly or "
                        "GPS and barometric altitude disagreed while GPS integrity was low.")
    if counts.get("emergency"):
        findings.append(f"{counts['emergency']} emergency squawk(s) over water; nearest ships were listed for search and rescue.")

    synthetic = bool(db.scalar("SELECT count(*) FROM incidents WHERE synthetic AND start_ts <= $end AND end_ts >= $start", p))
    days_with_data = max(0.0, (end - covered_from) / 86400)
    return {
        "generated_at": datetime.now(UTC).timestamp() * 1000,
        "start": start * 1000,
        "end": end * 1000,
        "period_label": f"{_fmt_date(start + 1, s)} – {_fmt_date(end, s)}",
        "days_with_data": round(days_with_data, 1),
        "mode": mode,
        "synthetic": synthetic or mode == "mock",
        "counts": counts,
        "type_labels": TYPE_LABEL,
        "total_incidents": sum(counts.values()),
        "observed": {k: int(v or 0) for k, v in observed.items()},
        "findings": findings,
        "hotspots": hotspots,
        "daily": daily,
        "notable": notable,
        "ports": stats.port_activity(db, s, start, end),
        "airports": stats.airport_activity(db, s, start, end),
        "region": {"lat_min": s.bbox_lat_min, "lat_max": s.bbox_lat_max, "lon_min": s.bbox_lon_min,
                   "lon_max": s.bbox_lon_max},
        "hotspot_points": [{"lat": h["lat"], "lon": h["lon"], "weight": h["degraded_aircraft"], "name": h["name"]}
                           for h in stats.hotspots(db, start, end, limit=25)],
        "incident_points": [{"lat": n["lat"], "lon": n["lon"], "type": n["type"]} for n in notable],
        "methodology": [
            f"Aircraft GPS degraded = NIC < {s.jam_nic_threshold} or NACp < {s.jam_nacp_threshold}; each aircraft is "
            f"counted once per H3 cell (resolution {s.h3_resolution}) per {s.jam_window_minutes:g}-minute window.",
            f"Cells with fewer than {s.jam_min_aircraft} aircraft are 'no data', never 'clear'.",
            f"Air spoofing: implied speed > {s.air_spoof_max_speed_kt:,.0f} kt, or GPS/baro altitude gap > "
            f"{s.air_spoof_alt_diff_ft:,.0f} ft with low NIC. Ship spoofing: implied speed > {s.sea_spoof_max_speed_kt:g} kn "
            f"or position ≥ {s.sea_on_land_min_inland_km:g} km inland outside ports.",
            f"Cross-domain: air and sea incidents in the same/neighbouring cells within ±{s.cross_time_minutes:g} min.",
            f"Dark ship: silent > {s.dark_silence_hours:g} h where other ships were still received; rendezvous: "
            f"< {s.rdv_max_distance_m:g} m, < {s.rdv_max_speed_kt:g} kn, ≥ {s.rdv_min_duration_minutes:g} min, "
            f"> {s.rdv_min_offshore_nm:g} nm offshore.",
        ],
        "sources": _sources(mode),
        "place_names_note": "Place names from Natural Earth and OurAirports; sea-area outlines are approximate.",
    }


def _sources(mode: str) -> list[str]:
    if mode == "mock":
        return ["All aircraft and ships in this brief are SIMULATED (AIRSKY mock mode) with scripted test events."]
    out = ["Aircraft: adsb.lol (ODbL 1.0)" + (" daily history archive" if mode == "replay" else ", adsb.fi")]
    out.append("Ships: SIMULATED (no free historical AIS)" if mode == "replay" else "Ships: aisstream.io")
    return out


def to_json(brief: dict[str, Any]) -> str:
    return json.dumps(brief, default=str)

