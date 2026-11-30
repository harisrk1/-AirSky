"""
6.7 Emergencies over water — aircraft squawking 7700 (emergency) or 7600
(radio failure) whose position is over the sea, with the nearest ships listed
(distance and bearing from the aircraft) to support search and rescue.
"""

from __future__ import annotations

import pandas as pd

from airsky import places
from airsky.config import Settings
from airsky.geo import bearing_deg, compass, haversine_km_np
from airsky.incidents import Observation

MEANING = {"7700": "general emergency", "7600": "radio failure", "7500": "unlawful interference"}


def nearest_ships(ships: pd.DataFrame, lat: float, lon: float, n: int) -> list[dict[str, object]]:
    if ships.empty:
        return []
    d = haversine_km_np(lat, lon, ships["lat"].to_numpy(), ships["lon"].to_numpy())
    order = d.argsort()[:n]
    out = []
    for i in order:
        r = ships.iloc[int(i)]
        brg = bearing_deg(lat, lon, float(r["lat"]), float(r["lon"]))
        out.append({"mmsi": int(r["mmsi"]), "name": (str(r["name"] or "").strip() or f"MMSI {int(r['mmsi'])}"),
                    "distance_km": round(float(d[i]), 1), "bearing": round(brg), "compass": compass(brg),
                    "sog": None if pd.isna(r["sog"]) else round(float(r["sog"]), 1)})
    return out


def detect(air: pd.DataFrame, ships: pd.DataFrame, s: Settings, since: float) -> list[Observation]:
    """air: recent aircraft positions (t, hex, callsign, lat, lon, alt_baro, squawk, on_ground);
    ships: latest position of each ship heard recently (mmsi, name, lat, lon, sog)."""
    if air.empty:
        return []
    em = air[(air["t"] > since) & air["squawk"].isin(s.emergency_squawks) & ~air["on_ground"].fillna(False).astype(bool)]
    obs: list[Observation] = []
    for (hex_id, squawk), g in em.groupby(["hex", "squawk"]):
        last = g.sort_values("t").iloc[-1]
        lat, lon = float(last["lat"]), float(last["lon"])
        if places.is_on_land(lat, lon):
            continue  # over land — outside the scope of this detector
        n_reports = int((air[(air["hex"] == hex_id)]["squawk"] == squawk).sum())
        near = nearest_ships(ships, lat, lon, s.emergency_nearest_ships)
        coast_km = places.distance_to_coast_km(lat, lon)
        cs = str(last["callsign"] or "").strip() or str(hex_id)
        reasons = [
            f"Squawk {squawk} ({MEANING.get(str(squawk), 'emergency')}) in {n_reports} report(s)",
            f"Over water, {coast_km:,.0f} km from the nearest coast",
        ]
        if near:
            reasons.append(f"Nearest ship: {near[0]['name']} at {near[0]['distance_km']:,.0f} km {near[0]['compass']}")
        else:
            reasons.append("No ships currently received nearby (possible AIS coverage gap)")
        obs.append(Observation(
            type="emergency", key=f"emergency:{hex_id}:{squawk}", ts=float(last["t"]), start_ts=float(g["t"].min()),
            lat=lat, lon=lon, confidence=0.9 if n_reports >= 3 else 0.6, reasons=reasons,
            entities=[{"kind": "aircraft", "id": str(hex_id), "label": cs}]
            + [{"kind": "ship", "id": x["mmsi"], "label": x["name"], "distance_km": x["distance_km"]} for x in near],
            details={"hex": str(hex_id), "callsign": cs, "squawk": str(squawk), "nearest_ships": near,
                     "alt_ft": None if pd.isna(last["alt_baro"]) else int(last["alt_baro"]),
                     "coast_km": round(coast_km, 1)},
        ))
    return obs
