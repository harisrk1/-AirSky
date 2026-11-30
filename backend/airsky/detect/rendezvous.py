"""
6.6 At-sea rendezvous — two vessels meeting far offshore for a long time.

Flagged when two ships are:
  * within `rdv_max_distance_m` (500 m) of each other,
  * both slower than `rdv_max_speed_kt` (2 kn),
  * together for at least `rdv_min_duration_minutes` (60 min),
  * more than `rdv_min_offshore_nm` (20 nm) from the nearest coast,
  * and not inside a known anchorage.

Pairs of fishing boats (pair trawling) and harbour service craft (tugs, pilots,
SAR, port tenders, law enforcement) are ignored — they meet ships for a living.

How: recent slow reports are cut into 10-minute slices; in each slice every
ship's latest position is compared with nearby ships (a coarse grid keeps
this fast); a pair must be together in consecutive slices covering an hour.
"""

from __future__ import annotations

from collections import defaultdict

import numpy as np

from airsky import places
from airsky.config import Settings
from airsky.geo import KM_PER_NM, haversine_km
from airsky.incidents import Observation
from airsky.store.db import Database, to_utc_naive

SERVICE_TYPES = set(range(50, 56)) | {58}
FISHING = 30


def detect(db: Database, s: Settings, t: float) -> list[Observation]:
    start = t - s.rdv_lookback_hours * 3600
    slice_s = s.rdv_slice_minutes * 60
    df = db.df(
        """SELECT epoch(ts) AS t, mmsi, name, ship_type, lat, lon, sog FROM ship_positions
           WHERE ts > $a AND ts <= $b AND coalesce(sog, 99) < $v""",
        {"a": to_utc_naive(start), "b": to_utc_naive(t), "v": s.rdv_max_speed_kt},
    )
    if df.empty:
        return []
    df["slice"] = ((df["t"] - start) // slice_s).astype(int)
    last = df.sort_values("t").groupby(["slice", "mmsi"]).tail(1)
    names = df.groupby("mmsi")["name"].last().to_dict()
    types = df.groupby("mmsi")["ship_type"].last().to_dict()

    together: dict[tuple[int, int], dict[int, tuple[float, float, float]]] = defaultdict(dict)
    max_km = s.rdv_max_distance_m / 1000
    for sl, g in last.groupby("slice"):
        if len(g) < 2:
            continue
        # coarse 0.01° grid (~1 km) so we only compare ships that are close
        cells: dict[tuple[int, int], list[int]] = defaultdict(list)
        lat, lon, mm = g["lat"].to_numpy(), g["lon"].to_numpy(), g["mmsi"].to_numpy()
        for i in range(len(g)):
            cells[(int(lat[i] * 100), int(lon[i] * 100))].append(i)
        for (ci, cj), idxs in cells.items():
            cand = [k for di in (-1, 0, 1) for dj in (-1, 0, 1) for k in cells.get((ci + di, cj + dj), [])]
            for i in idxs:
                for k in cand:
                    if mm[k] <= mm[i]:
                        continue
                    d = haversine_km(lat[i], lon[i], lat[k], lon[k])
                    if d <= max_km:
                        together[(int(mm[i]), int(mm[k]))][int(sl)] = ((lat[i] + lat[k]) / 2, (lon[i] + lon[k]) / 2, d)

    last_slice = int((t - start) // slice_s)
    need = int(np.ceil(s.rdv_min_duration_minutes / s.rdv_slice_minutes))
    obs: list[Observation] = []
    for (a, b), slices in together.items():
        ta, tb = types.get(a), types.get(b)
        if (ta == FISHING and tb == FISHING) or ta in SERVICE_TYPES or tb in SERVICE_TYPES:
            continue
        # the run of consecutive slices that ends most recently (must still be ongoing / just ended)
        end = max(slices)
        if end < last_slice - 1:
            continue
        run, k = 0, end
        while k in slices:
            run += 1
            k -= 1
        if run < need:
            continue
        pts = [slices[x] for x in range(end - run + 1, end + 1)]
        mlat = float(np.mean([p[0] for p in pts]))
        mlon = float(np.mean([p[1] for p in pts]))
        if places.is_on_land(mlat, mlon) or places.in_anchorage(mlat, mlon):
            continue
        offshore_nm = places.distance_to_coast_km(mlat, mlon) / KM_PER_NM
        if offshore_nm < s.rdv_min_offshore_nm:
            continue
        first_t = start + (end - run + 1) * slice_s
        dur_min = run * s.rdv_slice_minutes
        max_d = max(p[2] for p in pts) * 1000
        na, nb = (names.get(a) or str(a)).strip(), (names.get(b) or str(b)).strip()
        conf = min(0.92, 0.5 + 0.1 * (dur_min / 60 - 1) + 0.1 * min(1.0, (offshore_nm - s.rdv_min_offshore_nm) / 30)
                   + (0.1 if max_d < 200 else 0))
        obs.append(Observation(
            type="rendezvous", key=f"rendezvous:{a}:{b}", ts=t, start_ts=first_t, lat=mlat, lon=mlon,
            confidence=conf,
            reasons=[
                (f"Within {max_d:,.0f} m of each other for {dur_min:.0f} min (threshold {s.rdv_max_distance_m:g} m / "
                f"{s.rdv_min_duration_minutes:g} min)"),
                f"Both slower than {s.rdv_max_speed_kt:g} kn",
                f"{offshore_nm:,.0f} nm from the nearest coast, outside known anchorages",
            ],
            entities=[{"kind": "ship", "id": a, "label": na}, {"kind": "ship", "id": b, "label": nb}],
            details={"mmsi_a": a, "mmsi_b": b, "name_a": na, "name_b": nb, "max_distance_m": round(max_d),
                     "offshore_nm": round(offshore_nm, 1), "duration_min": dur_min},
        ))
    return obs
