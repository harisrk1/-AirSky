"""
Synthetic AIS generator: realistic ship traffic plus injected test events.

Traffic
-------
* transit   — cargo ships / tankers sailing real-ish sea lanes between ports
               (routes come from `mock_world.sea_graph()` and never cross land),
               dwelling at anchorage between legs;
* anchored  — ships waiting at port anchorages;
* fishing   — small Class-B boats wandering off fishing harbours;
* tug       — harbour tugs;
* scenario  — hand-scripted vessels for the test events.

Realism that matters for the detectors
--------------------------------------
* Coverage: only ships within ~75 km of a coastal station are received —
  far offshore the sea layer goes quiet, exactly like real terrestrial AIS.
* A few % of reports are randomly lost.

Injected events (when `inject_events=True`, see `mock_world.EVENTS`)
--------------------------------------------------------------------
* dark        — tanker NOOR STAR switches AIS off near Karachi for 3¼ h;
* rendezvous  — ARABIAN DAWN and KHALIJ STAR meet 27 nm off Ormara for 2 h;
* cross       — ships near Chabahar report one identical false position inland;
* sea_only    — ships off Mumbai report circling positions (no air jamming there).
"""

from __future__ import annotations

import hashlib
import itertools
import math
from dataclasses import dataclass, field
from datetime import UTC, datetime

import numpy as np
import pandas as pd

from airsky import places
from airsky.geo import bearing_deg, destination, h3_cells, haversine_km
from airsky.ingest import mock_world as W

KN_TO_KMS = 1.852 / 3600.0

NAME_A = ["AL", "SEA", "OCEAN", "GULF", "ARABIAN", "STAR", "BLUE", "NOOR", "KHALIJ", "INDUS", "MAKRAN", "SAFE",
          "GOLDEN", "SILVER", "EASTERN", "CORAL", "DESERT", "MONSOON", "PEARL", "ROYAL"]
NAME_B = ["PRIDE", "SPIRIT", "VOYAGER", "TRADER", "HORIZON", "FORTUNE", "DAWN", "WAVE", "GLORY", "HOPE", "BREEZE",
          "CROWN", "EXPRESS", "MARINER", "NAVIGATOR", "SKY", "WIND", "LIGHT", "BRIDGE", "LEGEND"]
# Maritime Identification Digits of flags common in the region (synthetic MMSIs only)
MIDS = [463, 470, 461, 419, 422, 351, 352, 353, 370, 371, 636, 538, 563, 566, 215, 248, 477]
FISHING_HARBOURS = ["Karachi", "Gwadar", "Pasni", "Ormara", "Jiwani", "Mumbai", "Porbandar", "Kochi", "Muscat",
                    "Sur", "Chabahar", "Mangalore", "Mormugao"]
TRANSIT_PAIRS = [
    ("Jebel Ali", "Karachi"), ("Jebel Ali", "Mumbai"), ("Jebel Ali", "Port Qasim"), ("Dammam", "Karachi"),
    ("Hamad Port", "Mumbai"), ("Ras Laffan", "Colombo"), ("Fujairah", "Mundra"), ("Sohar", "Karachi"),
    ("Khalifa Port", "Gwadar"), ("Karachi", "Mumbai"), ("Port Qasim", "Colombo"), ("Bandar Abbas", "Mundra"),
    ("Jebel Ali", "Salalah"), ("Muscat", "Mumbai"), ("Ras Tanura", "Kochi"), ("Salalah", "Mumbai"),
    ("Karachi", "Salalah"), ("Duqm", "Kandla"), ("Fujairah", "Colombo"), ("Gwadar", "Muscat"),
    ("Khor Fakkan", "Chabahar"), ("Jebel Ali", "Gulf of Aden exit"), ("Fujairah", "Sri Lanka exit"),
    ("Karachi", "Gulf of Aden exit"), ("Mumbai", "Gulf of Aden exit"), ("Dammam", "southern exit"),
]


def _h(*parts: object) -> int:
    return int(hashlib.blake2b("|".join(map(str, parts)).encode(), digest_size=8).hexdigest(), 16)


@dataclass
class Ship:
    mmsi: int
    name: str
    ship_type: int
    kind: str
    report_s: float
    phase: float
    # transit / scenario path
    path: list[tuple[float, float]] = field(default_factory=list)
    cum: list[float] = field(default_factory=list)
    speed_kn: float = 0.0
    dwell_s: float = 0.0
    offset_s: float = 0.0
    lateral_km: float = 0.0
    # wandering (anchored / fishing / tug)
    base: tuple[float, float] = (0.0, 0.0)
    radius_km: float = 0.0
    period_s: float = 3600.0
    # scenario schedule: list of (cycle_offset_s, lat, lon)
    schedule: list[tuple[float, float, float]] = field(default_factory=list)


class MockSea:
    def __init__(self, t0: float, seed: int = 7, n_ships: int = 220, inject_events: bool = True) -> None:
        self.t0 = t0
        self.seed = seed
        self.inject = inject_events
        self.rng = np.random.default_rng(seed)
        self.ships: list[Ship] = []
        self._build(n_ships)
        self.by_mmsi = {s.mmsi: s for s in self.ships}

    # ------------------------------------------------------------ building --
    def _mmsi(self) -> int:
        mid = int(self.rng.choice(MIDS))
        return mid * 1_000_000 + int(self.rng.integers(100_000, 999_999))

    def _name(self) -> str:
        return f"{self.rng.choice(NAME_A)} {self.rng.choice(NAME_B)}"

    def _build(self, n: int) -> None:
        g = W.sea_graph()
        exits = {name: g.nodes.index(pt) for pt, name in W.EXITS.items() if pt in g.nodes}
        nodes = {**g.port_node, **exits}
        routes = []
        for a, b in TRANSIT_PAIRS:
            if a in nodes and b in nodes:
                r = g.route(nodes[a], nodes[b])
                if r and len(r) >= 2:
                    routes.append(r)
        n_transit, n_anchor, n_fish = int(n * 0.55), int(n * 0.2), int(n * 0.18)
        n_tug = max(0, n - n_transit - n_anchor - n_fish)

        for _ in range(n_transit):
            path = routes[int(self.rng.integers(len(routes)))]
            if self.rng.random() < 0.5:
                path = list(reversed(path))
            cum = W.polyline_length_km(path)
            speed = float(self.rng.uniform(10.5, 15.5))
            st = int(self.rng.choice([70, 70, 70, 80, 80, 60]))
            self.ships.append(Ship(
                self._mmsi(), self._name(), st, "transit", report_s=60, phase=float(self.rng.uniform(0, 60)),
                path=path, cum=cum, speed_kn=speed, dwell_s=float(self.rng.uniform(2, 8)) * 3600,
                offset_s=float(self.rng.uniform(0, 400_000)), lateral_km=float(self.rng.uniform(-1.4, 1.4)),
            ))

        anchorage_ports = [p for p in places.ports() if p.name in g.port_node]
        busy = {"Karachi": 4, "Port Qasim": 3, "Jebel Ali": 4, "Fujairah": 5, "Mumbai": 4, "Chabahar": 3,
                "Gwadar": 2, "Muscat": 2, "Sohar": 2}
        weights = np.array([busy.get(p.name, 1) for p in anchorage_ports], dtype=float)
        weights /= weights.sum()
        for _ in range(n_anchor):
            p = anchorage_ports[int(self.rng.choice(len(anchorage_ports), p=weights))]
            ap = g.nodes[g.port_node[p.name]]
            for _try in range(20):
                la, lo = destination(ap[0], ap[1], float(self.rng.uniform(0, 360)),
                                     float(self.rng.uniform(0.5, p.anchorage_radius_km * 0.5)))
                if not places.is_on_land(la, lo):
                    break
            else:
                la, lo = ap
            self.ships.append(Ship(
                self._mmsi(), self._name(), int(self.rng.choice([70, 80, 80])), "anchored", report_s=180,
                phase=float(self.rng.uniform(0, 180)), base=(la, lo), radius_km=0.08,
                period_s=float(self.rng.uniform(4, 8)) * 3600,
            ))

        harbours = {name: lat_lon for name, *lat_lon in places._reference_places()}
        fishing_bases: list[tuple[float, float]] = []
        for hname in FISHING_HARBOURS:
            if hname in harbours:
                la, lo = harbours[hname]
                for _try in range(30):
                    bla, blo = destination(la, lo, float(self.rng.uniform(0, 360)), float(self.rng.uniform(15, 40)))
                    if not places.is_on_land(bla, blo) and places.distance_to_coast_km(bla, blo) > 12:
                        fishing_bases.append((bla, blo))
                        break
        for i in range(n_fish):
            base = fishing_bases[i % len(fishing_bases)]
            self.ships.append(Ship(
                self._mmsi(), f"{self.rng.choice(['AL', 'SAGAR', 'MACHI', 'BAHAR', 'NOOR'])}-{self.rng.integers(1, 99)}",
                30, "fishing", report_s=120, phase=float(self.rng.uniform(0, 120)),
                base=base, radius_km=float(self.rng.uniform(3, 6)), period_s=float(self.rng.uniform(4, 6)) * 3600,
            ))
        for _ in range(n_tug):
            p = anchorage_ports[int(self.rng.integers(len(anchorage_ports)))]
            ap = g.nodes[g.port_node[p.name]]
            self.ships.append(Ship(
                self._mmsi(), f"TUG {self.rng.choice(NAME_B)}", 52, "tug", report_s=60,
                phase=float(self.rng.uniform(0, 60)), base=ap, radius_km=0.7, period_s=2400,
            ))

        if self.inject:
            self._scenario_ships()

    def _scenario_ships(self) -> None:
        h = 3600.0
        # Dark ship: Karachi approach → goes silent at 1:00 → reappears at 4:15 ~40 km away.
        self.ships.append(Ship(
            463_410_771, "NOOR STAR", 80, "scenario", report_s=60, phase=11,
            # slows to ~3 kn before switching off (as ships often do before a transfer)
            schedule=[(0, 24.76, 66.86), (1.05 * h, 24.685, 66.735), (1.3 * h, 24.675, 66.718), (4.5 * h, 24.50, 66.40),
                      (5.2 * h, 24.47, 66.25), (8 * h, 24.76, 66.86)],
        ))
        # Rendezvous pair off Ormara.
        m = W.EVENTS["rendezvous"]
        self.ships.append(Ship(
            370_552_104, "ARABIAN DAWN", 80, "scenario", report_s=60, phase=23,
            schedule=[(0, 24.47, 64.15), (2.0 * h, m.lat, m.lon), (4.0 * h, m.lat + 0.0008, m.lon + 0.0006),
                      (6.0 * h, 24.40, 64.85), (8 * h, 24.47, 64.15)],
        ))
        self.ships.append(Ship(
            636_019_388, "KHALIJ STAR", 70, "scenario", report_s=60, phase=41,
            schedule=[(0, 24.95, 64.75), (2.0 * h, m.lat + 0.0014, m.lon + 0.0011),
                      (4.0 * h, m.lat + 0.0019, m.lon + 0.0016), (6.0 * h, 24.98, 64.0), (8 * h, 24.95, 64.75)],
        ))
        # Ships waiting off Chabahar (inside AIS coverage) — they get spoofed in the cross event.
        g = W.sea_graph()
        ap = g.nodes[g.port_node["Chabahar"]]
        for k, (name, mmsi) in enumerate([("MAKRAN TRADER", 463_222_018), ("CHABAHAR LINK", 422_117_640),
                                          ("JIWANI EXPRESS", 463_908_311), ("SEA PEARL", 470_655_120)]):
            for brg in (180 + 25 * k, 200 + 25 * k, 160 + 25 * k):
                la, lo = destination(ap[0], ap[1], brg, 4.0 + 1.5 * k)
                if not places.is_on_land(la, lo):
                    break
            self.ships.append(Ship(
                mmsi, name, 70, "anchored", report_s=120, phase=7 + 13 * k, base=(la, lo), radius_km=0.08,
                period_s=6 * h,
            ))

    # ------------------------------------------------------------ motion --
    def state(self, s: Ship, t: float) -> tuple[float, float, float, float]:
        """True (lat, lon, sog_kn, cog_deg) of ship `s` at time t."""
        if s.kind == "transit":
            leg_s = s.cum[-1] / (s.speed_kn * KN_TO_KMS)
            period = 2 * leg_s + 2 * s.dwell_s
            u = (t + s.offset_s) % period
            if u < leg_s:
                la, lo, crs = W.point_along(s.path, s.cum, u * s.speed_kn * KN_TO_KMS)
                sog = s.speed_kn
            elif u < leg_s + s.dwell_s:
                la, lo, crs = W.point_along(s.path, s.cum, s.cum[-1])
                return la, lo, 0.2, crs
            elif u < 2 * leg_s + s.dwell_s:
                d = s.cum[-1] - (u - leg_s - s.dwell_s) * s.speed_kn * KN_TO_KMS
                la, lo, crs = W.point_along(s.path, s.cum, d)
                crs = (crs + 180) % 360
                sog = s.speed_kn
            else:
                la, lo, crs = W.point_along(s.path, s.cum, 0)
                return la, lo, 0.2, crs
            if s.lateral_km:
                # spread ships across the lane, but not near ports (narrow approaches)
                d_along = u * s.speed_kn * KN_TO_KMS if u < leg_s else s.cum[-1] - d
                taper = min(1.0, d_along / 25.0, (s.cum[-1] - d_along) / 25.0)
                la, lo = destination(la, lo, crs + 90, s.lateral_km * max(0.0, taper))
            return la, lo, sog, crs
        if s.kind == "scenario":
            off = W.cycle_offset(t, self.t0)
            sch = s.schedule
            for (o1, a1, b1), (o2, a2, b2) in itertools.pairwise(sch):
                if o1 <= off <= o2:
                    f = (off - o1) / max(1.0, o2 - o1)
                    la, lo = a1 + (a2 - a1) * f, b1 + (b2 - b1) * f
                    dist = haversine_km(a1, b1, a2, b2)
                    sog = dist / max(1.0, o2 - o1) / KN_TO_KMS
                    crs = bearing_deg(a1, b1, a2, b2) if dist > 0.01 else 0.0
                    # drifting together during the rendezvous: tiny slow circles
                    if sog < 0.3:
                        ang = 2 * math.pi * (t % 1800) / 1800 + s.phase
                        la, lo = destination(la, lo, math.degrees(ang), 0.05)
                        sog, crs = 0.6 + 0.3 * math.sin(ang), (math.degrees(ang) + 90) % 360
                    return la, lo, sog, crs
            return sch[-1][1], sch[-1][2], 0.0, 0.0
        # anchored / fishing / tug: smooth closed loops around a base point
        w = 2 * math.pi / s.period_s
        ph = s.phase
        dx = s.radius_km * math.sin(w * t + ph)
        dy = s.radius_km * math.sin(2 * w * t + ph * 1.7) * 0.6
        vx = s.radius_km * w * math.cos(w * t + ph)
        vy = s.radius_km * 0.6 * 2 * w * math.cos(2 * w * t + ph * 1.7)
        la = s.base[0] + dy / 111.0
        lo = s.base[1] + dx / (111.0 * math.cos(math.radians(s.base[0])))
        sog = math.hypot(vx, vy) / KN_TO_KMS
        crs = (math.degrees(math.atan2(vx, vy)) + 360) % 360
        return la, lo, sog, crs

    # ----------------------------------------------------------- reports --
    def reports(self, a: float, b: float, res: int = 4, bbox: tuple[float, float, float, float] | None = None
                ) -> pd.DataFrame:
        """All AIS reports with timestamps in (a, b], after coverage, losses and injected events."""
        rows: list[tuple] = []
        for s in self.ships:
            k0 = math.floor((a - s.phase) / s.report_s) + 1
            k1 = math.floor((b - s.phase) / s.report_s)
            for k in range(k0, k1 + 1):
                t = k * s.report_s + s.phase
                if _h(self.seed, s.mmsi, k) % 100 < 4:  # ~4% of messages lost
                    continue
                la, lo, sog, cog = self.state(s, t)
                rep = self._apply_events(s, t, la, lo, sog, cog)
                if rep is None:
                    continue
                rows.append((t, s.mmsi, s.name, s.ship_type, la, lo, *rep, (_h("rx", s.mmsi, k) % 1000) / 1000))
        if not rows:
            return pd.DataFrame(columns=["ts", "mmsi", "name", "ship_type", "lat", "lon", "sog", "cog", "heading",
                                         "h3_cell", "source"])
        arr = pd.DataFrame(rows, columns=["t", "mmsi", "name", "ship_type", "true_lat", "true_lon", "lat", "lon",
                                          "sog", "cog", "rx"])
        # Reception depends on where the ship REALLY is (a spoofed ship is still near a station);
        # near the edge of range messages get through only some of the time.
        p_rx = W.ais_reception_probability(arr["true_lat"].to_numpy(), arr["true_lon"].to_numpy())
        arr = arr[arr["rx"].to_numpy() < p_rx]
        if bbox is not None:
            arr = arr[arr.lat.between(bbox[0], bbox[1]) & arr.lon.between(bbox[2], bbox[3])]
        df = pd.DataFrame({
            "ts": [datetime.fromtimestamp(t, tz=UTC).replace(tzinfo=None) for t in arr["t"]],
            "mmsi": arr["mmsi"].astype("int64"), "name": arr["name"], "ship_type": arr["ship_type"],
            "lat": arr["lat"].round(6), "lon": arr["lon"].round(6), "sog": arr["sog"].round(1),
            "cog": arr["cog"].round(1), "heading": arr["cog"].round(0),
        })
        df["h3_cell"] = h3_cells(df["lat"].to_numpy(), df["lon"].to_numpy(), res) if len(df) else []
        df["source"] = "mock"
        return df.sort_values("ts").reset_index(drop=True)

    def _apply_events(self, s: Ship, t: float, la: float, lo: float, sog: float, cog: float
                      ) -> tuple[float, float, float, float] | None:
        """Return the REPORTED (lat, lon, sog, cog), or None if the ship is silent."""
        if not self.inject:
            return la, lo, sog, cog
        t0 = self.t0
        if s.name == "NOOR STAR" and W.event_active("dark", t, t0):
            return None  # AIS switched off
        e = W.EVENTS["cross"]
        if W.event_active("cross", t, t0) and haversine_km(la, lo, e.lat, e.lon) <= e.radius_km:
            if _h("cross", s.mmsi, int(t // 60)) % 100 < 80:
                tl, tn = W.SPOOF_TARGET
                j = (_h("j", s.mmsi, int(t)) % 1000) / 1000.0
                return tl + (j - 0.5) * 0.004, tn + (0.5 - j) * 0.004, sog, cog
        e = W.EVENTS["sea_only"]
        if W.event_active("sea_only", t, t0) and haversine_km(la, lo, e.lat, e.lon) <= e.radius_km:
            # classic "circle spoofing": reported positions run round a 6 km circle every 10 minutes
            ang = 2 * math.pi * ((t % 600) / 600) + (s.mmsi % 360) * math.pi / 180
            cla, clo = destination(e.lat, e.lon - 0.25, math.degrees(ang), 6.0)
            return cla, clo, sog, (math.degrees(ang) + 90) % 360
        return la, lo, sog, cog
