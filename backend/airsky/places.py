"""
Static geography: land, coastline, countries, ports, airports and sea areas.

Used by the detectors ("is this ship on land?", "how far offshore is it?",
"is that a port or an anchorage?") and by the plain-language summaries
("over the Gulf of Oman, 40 km SE of Jask").
"""

from __future__ import annotations

import csv
import json
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import numpy.typing as npt
import shapely
from shapely.geometry import Point, Polygon, shape
from shapely.ops import nearest_points

from airsky.config import PACKAGE_DIR
from airsky.geo import bearing_deg, compass, haversine_km, haversine_km_np

STATIC = PACKAGE_DIR / "static_data"


@dataclass(frozen=True)
class Port:
    name: str
    country: str
    lat: float
    lon: float
    radius_km: float
    anchorage_radius_km: float
    featured: bool = False


@dataclass(frozen=True)
class Airport:
    ident: str
    iata: str
    name: str
    kind: str
    lat: float
    lon: float
    country: str
    municipality: str


# Rough outlines of the named seas in the region (lon, lat).  Checked in order,
# so smaller areas (straits, gulfs) come before the big ones.  Good enough for
# wording a summary — not for legal boundaries.
SEA_AREAS: list[tuple[str, list[tuple[float, float]]]] = [
    ("the Strait of Hormuz", [(55.9, 26.1), (55.95, 27.0), (56.9, 27.35), (57.05, 26.3), (56.45, 25.95)]),
    # Outlines may overlap land on purpose: land is always classified by country first.
    ("the Persian Gulf", [(47.5, 30.8), (50.3, 30.8), (52.0, 28.6), (54.5, 27.3), (55.95, 27.0), (55.9, 26.1),
                          (56.05, 25.4), (55.0, 24.2), (53.0, 23.5), (51.4, 23.6), (50.0, 25.0), (48.3, 27.9),
                          (47.5, 29.5)]),
    ("the Gulf of Oman", [(56.0, 25.0), (56.45, 25.95), (57.05, 26.3), (58.6, 25.7), (61.7, 25.15), (59.9, 22.4),
                          (58.7, 23.5), (57.2, 23.8), (56.3, 24.4)]),
    ("the Gulf of Aden", [(43.0, 10.8), (51.4, 11.4), (51.4, 15.6), (45.0, 13.6), (43.0, 12.9)]),
    ("the Caspian Sea", [(46.5, 40.5), (53.5, 40.5), (54.6, 37.2), (53.8, 36.4), (50.8, 36.5), (48.7, 37.4),
                         (48.6, 38.6), (49.4, 40.2)]),
    ("the Gulf of Kutch", [(68.5, 22.2), (70.5, 22.2), (70.5, 23.2), (68.5, 23.6)]),
    ("the Gulf of Khambhat", [(71.8, 20.6), (73.0, 20.6), (72.9, 22.4), (71.9, 21.9)]),
    ("the Laccadive Sea", [(72.0, 5.0), (80.5, 5.0), (79.5, 8.5), (77.5, 8.0), (76.0, 10.0), (75.3, 12.0),
                           (72.0, 12.0)]),
]


@lru_cache
def land() -> shapely.Geometry:
    """Union of all land polygons in the region (prepared for fast queries)."""
    data = json.loads((STATIC / "land.geojson").read_text())
    geom = shapely.union_all([shape(f["geometry"]) for f in data["features"]])
    shapely.prepare(geom)
    return geom


@lru_cache
def coastline() -> shapely.Geometry:
    geom = land().boundary
    shapely.prepare(geom)
    return geom


@lru_cache
def countries() -> list[tuple[str, shapely.Geometry]]:
    data = json.loads((STATIC / "countries.geojson").read_text())
    out = []
    for f in data["features"]:
        g = shape(f["geometry"])
        shapely.prepare(g)
        out.append((f["properties"]["name"], g))
    return out


@lru_cache
def ports() -> list[Port]:
    data = json.loads((STATIC / "ports.json").read_text())
    return [Port(**{k: v for k, v in p.items() if k in Port.__dataclass_fields__}) for p in data["ports"]]


@lru_cache
def featured_airport_idents() -> list[str]:
    return list(json.loads((STATIC / "ports.json").read_text()).get("featured_airports", []))


@lru_cache
def airports() -> list[Airport]:
    with (STATIC / "airports.csv").open() as f:
        return [
            Airport(r["ident"], r["iata"], r["name"], r["type"], float(r["lat"]), float(r["lon"]),
                    r["country"], r["municipality"])
            for r in csv.DictReader(f)
        ]


@lru_cache
def _sea_polys() -> list[tuple[str, Polygon]]:
    return [(name, Polygon(coords)) for name, coords in SEA_AREAS]


# --------------------------------------------------------------------------- #
# Queries
# --------------------------------------------------------------------------- #
def on_land_mask(lats: npt.ArrayLike, lons: npt.ArrayLike) -> npt.NDArray[np.bool_]:
    """Vectorised: True where the point is on land."""
    return np.asarray(shapely.contains_xy(land(), np.asarray(lons, float), np.asarray(lats, float)), dtype=bool)


def is_on_land(lat: float, lon: float) -> bool:
    return bool(shapely.contains_xy(land(), lon, lat))


def distance_to_coast_km(lat: float, lon: float) -> float:
    """Distance from a point to the nearest coastline (km), on land or at sea."""
    p = Point(lon, lat)
    near = nearest_points(coastline(), p)[0]
    return haversine_km(lat, lon, near.y, near.x)


def nearest_port(lat: float, lon: float) -> tuple[Port, float]:
    ps = ports()
    d = haversine_km_np(lat, lon, [p.lat for p in ps], [p.lon for p in ps])
    i = int(np.argmin(d))
    return ps[i], float(d[i])


def in_port(lat: float, lon: float, extra_km: float = 0.0) -> Port | None:
    p, d = nearest_port(lat, lon)
    return p if d <= p.radius_km + extra_km else None


def in_anchorage(lat: float, lon: float) -> Port | None:
    p, d = nearest_port(lat, lon)
    return p if d <= p.anchorage_radius_km else None


def port_mask(lats: npt.ArrayLike, lons: npt.ArrayLike, radius_km: float) -> npt.NDArray[np.bool_]:
    """Vectorised: True where a point is within radius_km of any port."""
    la, lo = np.asarray(lats, float), np.asarray(lons, float)
    out = np.zeros(la.shape, dtype=bool)
    for p in ports():
        out |= haversine_km_np(la, lo, p.lat, p.lon) <= max(radius_km, p.radius_km)
    return out


def country_at(lat: float, lon: float) -> str | None:
    for name, g in countries():
        if shapely.contains_xy(g, lon, lat):
            return name
    return None


def sea_area(lat: float, lon: float) -> str:
    for name, poly in _sea_polys():
        if poly.contains(Point(lon, lat)):
            return name
    if lon < 52 and lat < 16:
        return "the western Arabian Sea"
    if lat >= 20:
        return "the northern Arabian Sea"
    if lat >= 12:
        return "the central Arabian Sea"
    return "the southern Arabian Sea"


@lru_cache
def _reference_places() -> list[tuple[str, float, float]]:
    """Named places used as 'near X' anchors: ports + large airports' cities."""
    out = [(p.name, p.lat, p.lon) for p in ports()]
    extra = json.loads((STATIC / "ports.json").read_text()).get("reference_places", [])
    out += [(r["name"], r["lat"], r["lon"]) for r in extra]
    seen = {name for name, _, _ in out}
    for a in airports():
        name = (a.municipality or a.name).split("(")[0].strip()
        if a.kind == "large_airport" and name and name not in seen:
            out.append((name, a.lat, a.lon))
            seen.add(name)
    return out


def nearest_place(lat: float, lon: float) -> tuple[str, float, float]:
    """(name, distance_km, bearing_from_place_deg) of the closest reference place."""
    places = _reference_places()
    d = haversine_km_np(lat, lon, [p[1] for p in places], [p[2] for p in places])
    i = int(np.argmin(d))
    name, plat, plon = places[i]
    return name, float(d[i]), bearing_deg(plat, plon, lat, lon)


def describe(lat: float, lon: float) -> str:
    """Human description of a location, e.g. 'over the Gulf of Oman, 60 km SE of Jask'."""
    name, dist, brg = nearest_place(lat, lon)
    rel = f"near {name}" if dist < 25 else f"{dist:,.0f} km {compass(brg)} of {name}" if dist < 400 else ""
    if is_on_land(lat, lon):
        country = country_at(lat, lon)
        if country in _NEEDS_THE:
            country = f"the {country}"
        where = f"over {country}" if country else "over land"
        return f"{where}, {rel}" if rel else where
    where = f"over {sea_area(lat, lon)}"
    return f"{where}, {rel}" if rel else where


_NEEDS_THE = {"United Arab Emirates", "Maldives"}


def short_area(lat: float, lon: float) -> str:
    """Short label for lists: 'Gulf of Oman' / 'Pakistan'."""
    if is_on_land(lat, lon):
        c = country_at(lat, lon) or "Land"
        return "UAE" if c == "United Arab Emirates" else c
    s = sea_area(lat, lon)
    return s[4:] if s.startswith("the ") else s
