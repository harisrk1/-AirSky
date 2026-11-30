"""
Build AIRSKY's small static datasets (run once; the results are committed).

Outputs (in backend/airsky/static_data/):
  * land.geojson       — Natural Earth 1:10m land, clipped to the focus region (+ margin)
  * countries.geojson  — Natural Earth 1:10m countries with names, clipped the same way
  * airports.csv       — large + medium airports inside the region (OurAirports)

Sources and licences:
  * Natural Earth (public domain), via the `world-atlas` npm package (ISC) which
    packages it as TopoJSON — downloaded from the npm registry.
  * OurAirports (public domain) — https://ourairports.com/data/

Usage:
    python scripts/build_static_data.py            # uses the bbox from config / .env
"""

from __future__ import annotations

import csv
import io
import json
import sys
import tarfile
from pathlib import Path
from typing import Any

import httpx
from shapely.geometry import box, mapping, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from airsky.config import get_settings  # noqa: E402

OUT = ROOT / "backend" / "airsky" / "static_data"
WORLD_ATLAS = "https://registry.npmjs.org/world-atlas/-/world-atlas-2.0.2.tgz"
OURAIRPORTS = "https://davidmegginson.github.io/ourairports-data/airports.csv"
MARGIN_DEG = 3.0  # keep a little land outside the box so coasts at the edge are correct


# --------------------------------------------------------------------------- #
# Minimal TopoJSON decoder (enough for world-atlas: quantized Polygon/MultiPolygon)
# --------------------------------------------------------------------------- #
def decode_arcs(topo: dict[str, Any]) -> list[list[tuple[float, float]]]:
    """Turn delta-encoded, quantized arcs into absolute lon/lat coordinates."""
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    arcs: list[list[tuple[float, float]]] = []
    for arc in topo["arcs"]:
        x = y = 0
        pts: list[tuple[float, float]] = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)
    return arcs


def ring_coords(ring: list[int], arcs: list[list[tuple[float, float]]]) -> list[tuple[float, float]]:
    coords: list[tuple[float, float]] = []
    for idx in ring:
        pts = arcs[idx] if idx >= 0 else list(reversed(arcs[~idx]))
        # consecutive arcs share their joining point — drop the duplicate
        coords.extend(pts if not coords else pts[1:])
    return coords


def geometry_to_geojson(geom: dict[str, Any], arcs: list[list[tuple[float, float]]]) -> dict[str, Any] | None:
    def poly(rings: list[list[int]]) -> list[list[tuple[float, float]]] | None:
        # Quantization can collapse tiny islands to < 4 points; drop those rings.
        out = [c for c in (ring_coords(r, arcs) for r in rings) if len(c) >= 4]
        first = ring_coords(rings[0], arcs) if rings else []
        return out if out and len(first) >= 4 else None

    t = geom.get("type")
    polys = [geom["arcs"]] if t == "Polygon" else geom.get("arcs", []) if t == "MultiPolygon" else []
    coords = [p for p in (poly(rings) for rings in polys) if p]
    if not coords:
        return None
    return {"type": "MultiPolygon", "coordinates": coords}


def main() -> None:
    s = get_settings()
    OUT.mkdir(parents=True, exist_ok=True)
    clip = box(
        s.bbox_lon_min - MARGIN_DEG, s.bbox_lat_min - MARGIN_DEG,
        s.bbox_lon_max + MARGIN_DEG, s.bbox_lat_max + MARGIN_DEG,
    )

    print("Downloading Natural Earth (world-atlas) …")
    raw = httpx.get(WORLD_ATLAS, timeout=60, follow_redirects=True).content
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as tar:
        member = tar.extractfile("package/countries-10m.json")
        assert member is not None
        topo = json.load(member)
    arcs = decode_arcs(topo)

    # Countries (with names) clipped to the region
    features = []
    for g in topo["objects"]["countries"]["geometries"]:
        gj = geometry_to_geojson(g, arcs)
        if gj is None:
            continue
        geom = shape(gj).buffer(0)
        if not geom.intersects(clip):
            continue
        clipped = geom.intersection(clip).simplify(0.002, preserve_topology=True)
        if clipped.is_empty:
            continue
        features.append({
            "type": "Feature",
            "properties": {"name": g.get("properties", {}).get("name", "")},
            "geometry": mapping(clipped),
        })
    (OUT / "countries.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    print(f"  countries.geojson: {len(features)} countries")

    # Land = union of the land object (includes small islands not in any country)
    land_geoms = []
    for g in topo["objects"]["land"]["geometries"]:
        gj = geometry_to_geojson(g, arcs)
        if gj is not None:
            land_geoms.append(shape(gj).buffer(0))
    land = unary_union(land_geoms).intersection(clip).simplify(0.002, preserve_topology=True)
    (OUT / "land.geojson").write_text(json.dumps({
        "type": "FeatureCollection",
        "features": [{"type": "Feature", "properties": {}, "geometry": mapping(land)}],
    }))
    print(f"  land.geojson: {(OUT / 'land.geojson').stat().st_size / 1e6:.1f} MB")

    print("Downloading OurAirports …")
    text = httpx.get(OURAIRPORTS, timeout=120, follow_redirects=True).text
    rows = []
    for r in csv.DictReader(io.StringIO(text)):
        if r["type"] not in ("large_airport", "medium_airport"):
            continue
        try:
            lat, lon = float(r["latitude_deg"]), float(r["longitude_deg"])
        except ValueError:
            continue
        if not s.in_bbox(lat, lon):
            continue
        rows.append({
            "ident": r["ident"], "iata": r["iata_code"], "name": r["name"], "type": r["type"],
            "lat": round(lat, 5), "lon": round(lon, 5), "country": r["iso_country"],
            "municipality": r["municipality"],
        })
    rows.sort(key=lambda r: (r["type"] != "large_airport", r["ident"]))
    with (OUT / "airports.csv").open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    print(f"  airports.csv: {len(rows)} airports")


if __name__ == "__main__":
    main()
