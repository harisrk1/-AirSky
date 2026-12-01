"""
Synthetic ADS-B generator: a steady flow of flights over the region plus
injected GPS-interference events.

Flights fly great-circle routes between the region's big airports (and to /
from the edges of the box, for overflights), climb to cruise, cruise at
~460 kt and descend.  Each aircraft reports every 15 s, if a ground receiver
can hear it (no coverage far out over the Arabian Sea — just like reality).

Callsigns use invented airline codes so nothing here can be mistaken for a
real flight.

Injected events (see `mock_world.EVENTS`):
* cross        — aircraft inside the Makran-coast zone report NIC/NACp ≈ 0 (jamming);
* air_jump     — one flight's position jumps ~150 nm north and back, with GPS/baro mismatch;
* air_cluster  — aircraft over the Gulf snap to one identical false position;
* emergency    — a flight squawks 7700 over the Arabian Sea.
"""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any

import numpy as np
import pandas as pd

from airsky import places
from airsky.geo import bearing_deg, h3_cells, haversine_km
from airsky.ingest import mock_world as W

REPORT_S = 15.0
CRUISE_KT = 460.0
KT_TO_KMS = 1.852 / 3600.0

# (ident, weight) — hubs get more traffic
AIRPORTS: list[tuple[str, float]] = [
    ("OMDB", 6), ("OTHH", 4), ("OMAA", 3), ("OPKC", 3), ("OPLA", 2), ("OPIS", 2), ("VABB", 4), ("VIDP", 3),
    ("OOMS", 2), ("OBBI", 1.5), ("OKKK", 1.5), ("OERK", 2), ("VAAH", 1.5), ("VOBL", 2), ("VOHS", 1.5),
    ("VCBI", 1.5), ("OPGD", 0.5), ("OOSA", 0.7), ("OAKB", 0.5), ("OPPS", 0.6), ("OPMT", 0.6), ("OPQT", 0.4),
]
# Points just outside the box, for flights entering/leaving the region (lat, lon, name)
EDGES = [(41.5, 47.0, "Caucasus"), (41.5, 68.0, "Central Asia"), (3.5, 60.0, "Indian Ocean"),
         (12.5, 43.0, "Red Sea"), (30.0, 43.5, "Levant"), (3.5, 82.0, "Malacca")]
AIRLINES = ["ZRX", "XAS", "ZKH", "XGF", "ZQA", "XMK", "ZAB", "XDL"]
TYPES = ["A320", "A20N", "A21N", "B738", "B38M", "B77W", "B789", "A333", "A359", "AT76"]


def _h(*parts: object) -> int:
    return int(hashlib.blake2b("|".join(map(str, parts)).encode(), digest_size=8).hexdigest(), 16)


@dataclass(frozen=True)
class Flight:
    key: str
    hex: str
    callsign: str
    ac_type: str
    a: tuple[float, float]
    b: tuple[float, float]
    dep: float
    dur: float
    cruise_ft: int
    a_is_airport: bool
    b_is_airport: bool
    old_avionics: bool  # older transponder → reports NACp 7 (background noise)

    def position(self, t: float) -> tuple[float, float, float, int, float]:
        """(lat, lon, track, alt_ft, gs_kt) at time t."""
        f = min(max((t - self.dep) / self.dur, 0.0), 1.0)
        lat, lon = _slerp(self.a, self.b, f)
        # on a great circle the current track is the initial bearing towards the destination
        track = bearing_deg(lat, lon, *self.b) if f < 0.999 else bearing_deg(*self.a, *self.b)
        since, until = t - self.dep, self.dep + self.dur - t
        alt = float(self.cruise_ft)
        if self.a_is_airport:
            alt = min(alt, since / 60 * 2200)
        if self.b_is_airport:
            alt = min(alt, until / 60 * 1800)
        alt = max(0.0, alt)
        gs = 250 + (CRUISE_KT - 250) * min(1.0, alt / 25000)
        return lat, lon, track, int(round(alt / 25) * 25), gs


def _slerp(a: tuple[float, float], b: tuple[float, float], f: float) -> tuple[float, float]:
    """Point a fraction f of the way along the great circle from a to b (plain math: fast for scalars)."""
    p1, l1, p2, l2 = math.radians(a[0]), math.radians(a[1]), math.radians(b[0]), math.radians(b[1])
    x1, y1, z1 = math.cos(p1) * math.cos(l1), math.cos(p1) * math.sin(l1), math.sin(p1)
    x2, y2, z2 = math.cos(p2) * math.cos(l2), math.cos(p2) * math.sin(l2), math.sin(p2)
    om = math.acos(min(1.0, max(-1.0, x1 * x2 + y1 * y2 + z1 * z2)))
    if om < 1e-9:
        return a
    so = math.sin(om)
    k1, k2 = math.sin((1 - f) * om) / so, math.sin(f * om) / so
    x, y, z = k1 * x1 + k2 * x2, k1 * y1 + k2 * y2, k1 * z1 + k2 * z2
    return math.degrees(math.asin(max(-1.0, min(1.0, z)))), math.degrees(math.atan2(y, x))


@lru_cache
def _airport_coords() -> dict[str, tuple[float, float]]:
    return {a.ident: (a.lat, a.lon) for a in places.airports()}


class MockSky:
    def __init__(self, t0: float, seed: int = 7, n_airborne: int = 170, inject_events: bool = True) -> None:
        self.t0 = t0
        self.seed = seed
        self.inject = inject_events
        coords = _airport_coords()
        self.airports = [(i, coords[i], w) for i, w in AIRPORTS if i in coords]
        w = np.array([x[2] for x in self.airports], dtype=float)
        self.weights = w / w.sum()
        self.avg_dur = 2.4 * 3600
        self.gap = self.avg_dur / max(1, n_airborne)
        self._cache: dict[int, Flight] = {}
        self._const: dict[str, tuple[int, str, int]] = {}

    # ----------------------------------------------------------- schedule --
    def _slot(self, j: int) -> Flight:
        f = self._cache.get(j)
        if f is not None:
            return f
        rng = np.random.default_rng([self.seed, j & 0xFFFFFFFF, 99])
        edge = rng.random() < 0.22
        ia = int(rng.choice(len(self.airports), p=self.weights))
        _a_id, a, _ = self.airports[ia]
        if edge:
            e = EDGES[int(rng.integers(len(EDGES)))]
            b, b_air = (e[0], e[1]), False
        else:
            ib = ia
            while ib == ia:
                ib = int(rng.choice(len(self.airports), p=self.weights))
            b, b_air = self.airports[ib][1], True
        a_air = True
        if rng.random() < 0.5:  # half the flights go the other way
            a, b, a_air, b_air = b, a, b_air, a_air
        dist = haversine_km(*a, *b)
        dur = dist / (CRUISE_KT * KT_TO_KMS) + 900
        dep = self.t0 + j * self.gap + float(rng.uniform(-0.4, 0.4)) * self.gap
        hx = f"{int(rng.integers(0x700000, 0x8FFFFF)):06x}"
        f = Flight(
            key=f"s{j}", hex=hx, callsign=f"{AIRLINES[int(rng.integers(len(AIRLINES)))]}{int(rng.integers(10, 9999))}",
            ac_type=TYPES[int(rng.integers(len(TYPES)))], a=a, b=b, dep=dep, dur=dur,
            cruise_ft=int(rng.choice([31000, 33000, 35000, 37000, 39000])), a_is_airport=a_air, b_is_airport=b_air,
            old_avionics=bool(rng.random() < 0.004),
        )
        if len(self._cache) > 6000:
            self._cache.clear()
        self._cache[j] = f
        return f

    def _scenario_flights(self, cycle_start: float) -> list[Flight]:
        """Hand-placed flights that make sure the scripted events have aircraft in the right place."""
        c = _airport_coords()
        out = []
        h = 3600.0

        def through(key: str, a: str, b: str, point: tuple[float, float], at: float, cs: str, hx: str) -> Flight:
            pa, pb = c[a], c[b]
            dist = haversine_km(*pa, *pb)
            dur = dist / (CRUISE_KT * KT_TO_KMS) + 900
            # time to reach the point of closest approach along the route
            frac = min(0.95, max(0.05, haversine_km(*pa, *point) / dist))
            return Flight(key, hx, cs, "A20N", pa, pb, at - frac * dur, dur, 35000, True, True, False)

        e = W.EVENTS
        out.append(through("jump", "OOMS", "OPKC", (e["air_jump"].lat, e["air_jump"].lon),
                           cycle_start + (e["air_jump"].start + e["air_jump"].end) / 2, "XMK302", "7a1c22"))
        out.append(through("sq7700", "OMDB", "OPKC", (e["emergency"].lat, e["emergency"].lon),
                           cycle_start + e["emergency"].start + 0.12 * h, "ZKH418", "7b0d91"))
        # extra traffic through the jamming zone so the cross-domain event is well observed
        for k in range(16):
            a, b = (("OMDB", "OPKC"), ("OPKC", "OMDB"), ("OMAA", "OPLA"), ("OTHH", "OPKC"))[k % 4]
            out.append(through(f"x{k}", a, b, (e["cross"].lat, e["cross"].lon),
                               cycle_start + e["cross"].start + (k + 0.5) * (e["cross"].end - e["cross"].start) / 16,
                               f"{AIRLINES[k % len(AIRLINES)]}{700 + k}", f"7c{k:04x}"))
        return out

    def flights_between(self, a: float, b: float) -> list[Flight]:
        """Every flight airborne at some point in [a, b]."""
        max_dur = 6 * 3600
        j0 = math.floor((a - max_dur - self.t0) / self.gap) - 1
        j1 = math.ceil((b - self.t0) / self.gap) + 1
        out = [f for j in range(j0, j1 + 1) if (f := self._slot(j)).dep <= b and f.dep + f.dur >= a]
        if self.inject:
            c0 = self.t0 + math.floor((a - self.t0 - max_dur) / W.CYCLE_S) * W.CYCLE_S
            c = c0
            while c <= b:
                for f in self._scenario_flights(c):
                    if f.dep <= b and f.dep + f.dur >= a:
                        out.append(f)
                c += W.CYCLE_S
        return out

    def _constants(self, f: Flight) -> tuple[int, str, int]:
        """Per-aircraft values that never change: NACp, squawk, GPS-minus-baro offset."""
        c = self._const.get(f.hex)
        if c is None:
            nacp = 7 if f.old_avionics else (9 if _h(f.hex) % 3 else 10)
            c = (nacp, f"{(_h('sq', f.hex) % 7000) + 1000:04d}", 300 + int(_h("ag", f.hex) % 500))
            self._const[f.hex] = c
        return c

    # ------------------------------------------------------------ reports --
    def reports(self, a: float, b: float, res: int = 4, bbox: tuple[float, float, float, float] | None = None
                ) -> pd.DataFrame:
        """All ADS-B reports with timestamps in (a, b]."""
        rows: list[tuple] = []
        for f in self.flights_between(a, b):
            k0 = max(0, math.floor((a - f.dep) / REPORT_S) + 1)
            k1 = math.floor((min(b, f.dep + f.dur) - f.dep) / REPORT_S)
            for k in range(k0, k1 + 1):
                t = f.dep + k * REPORT_S
                lat, lon, track, alt, gs = f.position(t)
                base_nacp, base_squawk, geom_off = self._constants(f)
                nic, nacp = 8, base_nacp
                squawk = base_squawk
                alt_geom = alt + geom_off
                ground = alt <= 0
                rep_lat, rep_lon = lat, lon
                if self.inject:
                    ev = self._apply_events(f, t, lat, lon)
                    if ev:
                        rep_lat, rep_lon = ev.get("lat", lat), ev.get("lon", lon)
                        nic, nacp = ev.get("nic", nic), ev.get("nacp", nacp)
                        squawk = ev.get("squawk", squawk)
                        alt_geom = alt + ev.get("alt_geom_delta", alt_geom - alt)
                rows.append((t, f.hex, f.callsign, f.ac_type, lat, lon, rep_lat, rep_lon, alt, alt_geom, gs, track,
                             nic, nacp, squawk, ground))
        cols = ["t", "hex", "callsign", "aircraft_type", "true_lat", "true_lon", "lat", "lon", "alt_baro", "alt_geom",
                "gs", "track", "nic", "nac_p", "squawk", "on_ground"]
        if not rows:
            return pd.DataFrame(columns=[c for c in cols if not c.startswith("true_") and c != "t"] + ["ts", "src_type",
                                                                                                    "h3_cell", "source"])
        df = pd.DataFrame(rows, columns=cols)
        df = df[W.adsb_covered(df["true_lat"].to_numpy(), df["true_lon"].to_numpy())]
        if bbox is not None:
            df = df[df.lat.between(bbox[0], bbox[1]) & df.lon.between(bbox[2], bbox[3])]
        df = df.copy()
        df["ts"] = [datetime.fromtimestamp(t, tz=UTC).replace(tzinfo=None) for t in df["t"]]
        df["src_type"] = "adsb_icao"
        df["source"] = "mock"
        df["lat"] = df["lat"].round(6)
        df["lon"] = df["lon"].round(6)
        df["h3_cell"] = h3_cells(df["lat"].to_numpy(), df["lon"].to_numpy(), res) if len(df) else []
        return df.drop(columns=["t", "true_lat", "true_lon"]).sort_values("ts").reset_index(drop=True)

    def _apply_events(self, f: Flight, t: float, lat: float, lon: float) -> dict[str, Any] | None:
        t0 = self.t0
        e = W.EVENTS["cross"]
        if W.event_active("cross", t, t0) and haversine_km(lat, lon, e.lat, e.lon) <= e.radius_km:
            if _h("jam", f.hex) % 100 < 85:  # most, not all, aircraft are affected
                return {"nic": int(_h("n", f.hex, int(t // 60)) % 3), "nacp": int(_h("p", f.hex, int(t // 60)) % 4)}
        if f.key == "jump" and W.event_active("air_jump", t, t0):
            k = int(t // REPORT_S)
            if k % 3 != 0:  # two out of three reports are spoofed
                return {"lat": lat + 2.45, "lon": lon + 0.4, "nic": 0, "nacp": 2, "alt_geom_delta": 4200}
            return {"nic": 2, "nacp": 3, "alt_geom_delta": 3900}
        e = W.EVENTS["air_cluster"]
        if W.event_active("air_cluster", t, t0) and haversine_km(lat, lon, e.lat, e.lon) <= e.radius_km:
            snap = int(t // REPORT_S) % 2 == 0
            tl, tn = W.AIR_SNAP_TARGET
            j = (_h("c", f.hex) % 100) / 100_000
            return {"lat": tl + j if snap else lat, "lon": tn - j if snap else lon, "nic": 0, "nacp": 0}
        if f.key == "sq7700" and W.event_active("emergency", t, t0):
            return {"squawk": "7700"}
        return None
