"""
The synthetic world used by mock mode (and by the tests).

Everything here is a *pure function of time*: given the scenario anchor `t0`
and a random seed, the position of every synthetic ship and aircraft at any
moment is always the same.  That makes back-filling history, streaming "live"
data and writing tests with known answers all use exactly the same code.

The scenario repeats every `CYCLE_S` seconds and contains one of each kind of
event AIRSKY detects (see `EVENTS` below), plus negative controls that must
NOT produce incidents (a ship sailing out of AIS coverage, sea spoofing with no
air interference nearby …).
"""

from __future__ import annotations

import heapq
import itertools
import math
from dataclasses import dataclass
from functools import lru_cache

import numpy as np

from airsky import places
from airsky.geo import destination, haversine_km, haversine_km_np

CYCLE_S = 8 * 3600  # the scripted scenario repeats every 8 hours


# --------------------------------------------------------------------------- #
# Scripted events (offsets are seconds from the start of each cycle)
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class Event:
    name: str
    kind: str
    start: float
    end: float
    lat: float
    lon: float
    radius_km: float = 0.0
    note: str = ""


H = 3600.0
EVENTS: dict[str, Event] = {
    # The signature scenario: GPS jamming over the Gulf of Oman / Makran coast that hits
    # aircraft AND ships at the same time.  Ships' AIS positions get pulled to one false
    # spot inland (a pattern seen in real Gulf spoofing).  → jamming + spoof_sea + cross_domain
    "cross": Event("Makran coast interference", "cross", 6.8 * H, 8.3 * H, 24.95, 59.9, radius_km=130,
                   note="false ship position inland"),
    # One aircraft whose position jumps ~150 nm and back (GPS spoofing), with GPS/baro altitude mismatch.
    "air_jump": Event("Aircraft position jump", "spoof_air", 3.0 * H, 3.25 * H, 24.4, 65.6),
    # Several aircraft snapping to the same false location over the Gulf.
    "air_cluster": Event("Aircraft snapping to one spot", "spoof_air_cluster", 4.0 * H, 4.25 * H, 26.3, 52.4,
                         radius_km=160),
    # Sea spoofing with NO air interference nearby — must NOT become cross-domain.
    "sea_only": Event("Ship spoofing (sea only)", "spoof_sea", 4.5 * H, 5.0 * H, 18.6, 72.4, radius_km=60),
    # A tanker switches its AIS off near Karachi (good coverage) for >3 h.
    "dark": Event("Dark tanker", "dark", 1.3 * H, 4.5 * H, 24.67, 66.71),
    # Two vessels meet ~27 nm off Ormara for 2 h.
    "rendezvous": Event("Rendezvous", "rendezvous", 2.0 * H, 4.0 * H, 24.72, 64.45),
    # Emergency squawk over water with ships nearby.
    "emergency": Event("Squawk 7700", "emergency", 5.15 * H, 5.6 * H, 24.75, 63.3),
}

# Where the spoofed ships are "teleported" to during the cross-domain event (inland Makran).
SPOOF_TARGET = (25.78, 60.05)
# Where the clustered aircraft are snapped to.
AIR_SNAP_TARGET = (26.95, 51.25)


def cycle_offset(t: float, t0: float) -> float:
    return (t - t0) % CYCLE_S


def event_active(name: str, t: float, t0: float) -> bool:
    e = EVENTS[name]
    off = cycle_offset(t, t0)
    return e.start <= off < e.end


def event_window(name: str, t: float, t0: float) -> tuple[float, float]:
    """Absolute [start, end) of the occurrence of `name` in the cycle containing t."""
    e = EVENTS[name]
    base = t - cycle_offset(t, t0)
    return base + e.start, base + e.end


# --------------------------------------------------------------------------- #
# Receivers (who can hear whom)
# --------------------------------------------------------------------------- #
@lru_cache
def ais_receivers() -> np.ndarray:
    """Coastal AIS receiving stations: every port and named coastal town (lat, lon)."""
    pts = [(p.lat, p.lon) for p in places.ports()]
    pts += [(r[1], r[2]) for r in places._reference_places() if places.distance_to_coast_km(r[1], r[2]) < 30]
    return np.array(pts, dtype=float)


AIS_RANGE_KM = 75.0  # typical terrestrial AIS range for a coastal station (~40 nm)
AIS_FRINGE_KM = (55.0, 90.0)  # reception gets patchy between these distances


def ais_distance_km(lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    rec = ais_receivers()
    d = haversine_km_np(lats[:, None], lons[:, None], rec[None, :, 0], rec[None, :, 1])
    return d.min(axis=1)


def ais_covered(lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    """True where a terrestrial AIS station would (reliably) hear a ship."""
    return ais_distance_km(lats, lons) <= AIS_RANGE_KM


def ais_reception_probability(lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    """1.0 close to a station, fading to 0 at the edge of range (like real VHF reception)."""
    d = ais_distance_km(lats, lons)
    lo, hi = AIS_FRINGE_KM
    return np.clip((hi - d) / (hi - lo), 0.0, 1.0)


@lru_cache
def adsb_receivers() -> np.ndarray:
    return np.array([(a.lat, a.lon) for a in places.airports()], dtype=float)


ADSB_RANGE_KM = 420.0  # aircraft at cruise are heard far further than ships


_ADSB_GRID: dict[tuple[int, int], bool] = {}


def adsb_covered(lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    """True where a ground station hears an aircraft (memoised on a 0.1° grid — coverage is smooth)."""
    keys = list(zip((np.asarray(lats) * 10).astype(int).tolist(), (np.asarray(lons) * 10).astype(int).tolist(),
                    strict=True))
    missing = [k for k in set(keys) if k not in _ADSB_GRID]
    if missing:
        rec = adsb_receivers()
        mla = np.array([k[0] / 10 + 0.05 for k in missing])
        mlo = np.array([k[1] / 10 + 0.05 for k in missing])
        d = haversine_km_np(mla[:, None], mlo[:, None], rec[None, :, 0], rec[None, :, 1]).min(axis=1)
        _ADSB_GRID.update({k: bool(v <= ADSB_RANGE_KM) for k, v in zip(missing, d, strict=True)})
    return np.array([_ADSB_GRID[k] for k in keys], dtype=bool)


# --------------------------------------------------------------------------- #
# Sea-lane graph (so synthetic ships never sail across land)
# --------------------------------------------------------------------------- #
SEA_WAYPOINTS: list[tuple[float, float]] = [
    # Persian Gulf → Strait of Hormuz → Gulf of Oman
    (29.3, 48.2), (29.75, 48.55), (29.55, 48.95), (28.7, 49.7), (27.8, 50.6), (27.2, 51.6), (26.6, 52.4), (26.0, 53.4), (25.5, 54.4),
    (25.95, 55.3), (26.4, 55.95), (26.5, 56.45), (26.95, 56.45), (26.72, 56.58), (26.0, 56.85), (25.4, 57.3), (24.95, 58.3), (24.5, 59.6),
    # Makran coast → Karachi → west India coast → Sri Lanka
    (24.75, 61.0), (24.8, 62.8), (24.6, 64.5), (24.45, 66.0), (23.6, 67.2), (22.6, 68.3), (21.3, 69.0),
    (20.2, 70.5), (19.0, 72.0), (17.0, 72.6), (15.0, 73.1), (13.0, 73.9), (11.0, 75.2), (9.0, 75.7),
    (7.5, 77.0), (6.2, 79.0),
    # Open Arabian Sea
    (22.5, 61.5), (20.5, 59.8), (18.5, 58.6), (16.5, 56.5), (14.5, 53.5), (13.0, 50.5), (12.2, 47.0),
    (19.5, 64.0), (17.0, 62.0), (14.0, 62.0), (10.0, 66.0), (8.0, 72.0), (21.0, 65.0), (12.0, 56.0),
    # Exits from the region
    (11.9, 45.2), (5.3, 78.5), (5.3, 62.0),
]
EXITS = {(11.9, 45.2): "Gulf of Aden exit", (5.3, 78.5): "Sri Lanka exit", (5.3, 62.0): "southern exit"}


def _segment_at_sea(a: tuple[float, float], b: tuple[float, float], step_km: float = 4.0) -> bool:
    d = haversine_km(*a, *b)
    n = max(2, int(d / step_km))
    lats = np.linspace(a[0], b[0], n)
    lons = np.linspace(a[1], b[1], n)
    return not places.on_land_mask(lats[1:-1], lons[1:-1]).any()


def _approach_point(lat: float, lon: float) -> tuple[float, float] | None:
    """A point at sea just off a port (search outwards in rings)."""
    for r in (3, 6, 10, 15, 22, 30):
        best = None
        for brg in range(0, 360, 20):
            la, lo = destination(lat, lon, brg, r)
            if not places.is_on_land(la, lo) and places.distance_to_coast_km(la, lo) >= 1.5:
                d_coast = places.distance_to_coast_km(la, lo)
                if best is None or d_coast < best[0]:
                    best = (d_coast, la, lo)
        if best:
            return best[1], best[2]
    return None


@dataclass
class SeaGraph:
    nodes: list[tuple[float, float]]
    edges: dict[int, list[tuple[int, float]]]
    port_node: dict[str, int]

    def route(self, a: int, b: int) -> list[tuple[float, float]] | None:
        dist = {a: 0.0}
        prev: dict[int, int] = {}
        pq = [(0.0, a)]
        while pq:
            d, u = heapq.heappop(pq)
            if u == b:
                break
            if d > dist.get(u, math.inf):
                continue
            for v, w in self.edges.get(u, []):
                nd = d + w
                if nd < dist.get(v, math.inf):
                    dist[v] = nd
                    prev[v] = u
                    heapq.heappush(pq, (nd, v))
        if b not in dist:
            return None
        path = [b]
        while path[-1] != a:
            path.append(prev[path[-1]])
        return [self.nodes[i] for i in reversed(path)]


@lru_cache
def sea_graph() -> SeaGraph:
    nodes = [w for w in SEA_WAYPOINTS if not places.is_on_land(*w)]
    port_node: dict[str, int] = {}
    for p in places.ports():
        ap = _approach_point(p.lat, p.lon)
        if ap is not None:
            port_node[p.name] = len(nodes)
            nodes.append(ap)
    edges: dict[int, list[tuple[int, float]]] = {i: [] for i in range(len(nodes))}
    for i in range(len(nodes)):
        for j in range(i + 1, len(nodes)):
            d = haversine_km(*nodes[i], *nodes[j])
            if d <= 850 and _segment_at_sea(nodes[i], nodes[j]):
                edges[i].append((j, d))
                edges[j].append((i, d))
    return SeaGraph(nodes, edges, port_node)


def polyline_length_km(path: list[tuple[float, float]]) -> list[float]:
    """Cumulative distance along a polyline (km), starting at 0."""
    out = [0.0]
    for a, b in itertools.pairwise(path):
        out.append(out[-1] + haversine_km(*a, *b))
    return out


def point_along(path: list[tuple[float, float]], cum: list[float], dist_km: float) -> tuple[float, float, float]:
    """(lat, lon, course_deg) at `dist_km` along a polyline."""
    from airsky.geo import bearing_deg

    dist_km = min(max(dist_km, 0.0), cum[-1])
    i = max(0, min(len(cum) - 2, int(np.searchsorted(cum, dist_km, side="right")) - 1))
    seg = cum[i + 1] - cum[i] or 1e-9
    f = (dist_km - cum[i]) / seg
    a, b = path[i], path[i + 1]
    lat = a[0] + (b[0] - a[0]) * f
    lon = a[1] + (b[1] - a[1]) * f
    return lat, lon, bearing_deg(a[0], a[1], b[0], b[1])
