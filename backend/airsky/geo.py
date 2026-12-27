"""Small, fast geography helpers (distances, bearings, H3 cells)."""

from __future__ import annotations

import math
import re
from collections.abc import Iterable, Sequence

import h3
import numpy as np
import numpy.typing as npt

EARTH_RADIUS_KM = 6371.0088
KM_PER_NM = 1.852

FloatArray = npt.NDArray[np.float64]


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in kilometres."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def haversine_km_np(lat1: npt.ArrayLike, lon1: npt.ArrayLike, lat2: npt.ArrayLike, lon2: npt.ArrayLike) -> FloatArray:
    """Vectorised great-circle distance in kilometres (numpy arrays in, array out)."""
    lat1, lon1, lat2, lon2 = (np.radians(np.asarray(x, dtype=float)) for x in (lat1, lon1, lat2, lon2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_KM * np.arcsin(np.minimum(1.0, np.sqrt(a)))


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Initial bearing from point 1 to point 2, degrees clockwise from north."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    x = math.sin(dl) * math.cos(p2)
    y = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


def compass(bearing: float) -> str:
    """16-point compass name for a bearing (e.g. 'NNE')."""
    names = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
    return names[int((bearing % 360) / 22.5 + 0.5) % 16]


def destination(lat: float, lon: float, bearing: float, dist_km: float) -> tuple[float, float]:
    """Point reached from (lat, lon) travelling dist_km on the given bearing."""
    d = dist_km / EARTH_RADIUS_KM
    b = math.radians(bearing)
    p1, l1 = math.radians(lat), math.radians(lon)
    p2 = math.asin(math.sin(p1) * math.cos(d) + math.cos(p1) * math.sin(d) * math.cos(b))
    l2 = l1 + math.atan2(math.sin(b) * math.sin(d) * math.cos(p1), math.cos(d) - math.sin(p1) * math.sin(p2))
    return math.degrees(p2), (math.degrees(l2) + 540) % 360 - 180


_NOT_CALLSIGN = re.compile(r"[^A-Z0-9]")


def clean_callsign(cs: object) -> str:
    """Upper-case A-Z/0-9 only; junk like '@@@@@@@@' becomes ''."""
    return _NOT_CALLSIGN.sub("", str(cs or "").upper())[:8]


def h3_cells(lats: Sequence[float] | FloatArray, lons: Sequence[float] | FloatArray, res: int) -> list[str]:
    """H3 cell id (hex string) for every lat/lon pair."""
    f = h3.latlng_to_cell
    return [f(la, lo, res) for la, lo in zip(lats, lons, strict=True)]


def h3_neighbourhood(cells: Iterable[str], ring: int) -> set[str]:
    """All cells within `ring` steps of any of the given cells (including them)."""
    out: set[str] = set()
    for c in cells:
        out.update(h3.grid_disk(c, ring))
    return out


def h3_components(cells: Iterable[str]) -> list[set[str]]:
    """Split a set of cells into connected groups (cells touching each other).

    Groups come back in a fixed order (by their smallest cell id), so the detectors
    that walk them give the same answer on every run: Python randomises the
    iteration order of string sets per process.
    """
    remaining = set(cells)
    groups: list[set[str]] = []
    for seed in sorted(remaining):
        if seed not in remaining:
            continue
        remaining.discard(seed)
        group, frontier = {seed}, [seed]
        while frontier:
            c = frontier.pop()
            for n in h3.grid_disk(c, 1):
                if n in remaining:
                    remaining.discard(n)
                    group.add(n)
                    frontier.append(n)
        groups.append(group)
    return groups


def cell_center(cell: str) -> tuple[float, float]:
    lat, lon = h3.cell_to_latlng(cell)
    return float(lat), float(lon)
