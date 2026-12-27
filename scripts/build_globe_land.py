"""
Build the land outline for the 3D globe (run once; the result is committed).

The globe needs the whole planet, with extra detail where the story happens:
  * the world from Natural Earth 1:50m, lightly simplified, tiny islands dropped;
  * the AIRSKY region (plus a margin) from Natural Earth 1:10m, as on the 2D map.

Output: frontend/src/globe/assets/land.json
  {"p": [[ring, ...], ...]}  polygons → rings → flat [lon*100, lat*100, ...] integers

Source and licence: Natural Earth (public domain), via the `world-atlas` npm package (ISC).

Usage:
    backend/.venv/bin/python scripts/build_globe_land.py
"""

from __future__ import annotations

import io
import json
import sys
import tarfile
from pathlib import Path
from typing import Any

import httpx
from shapely.geometry import MultiPolygon, Polygon, box, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from build_static_data import WORLD_ATLAS, decode_arcs, geometry_to_geojson  # noqa: E402

OUT = ROOT / "frontend" / "src" / "globe" / "assets" / "land.json"
REGION = box(42.0, 2.0, 83.0, 43.0)  # the AIRSKY box (lat 5..40, lon 45..80) plus 3 degrees


def load(tar: tarfile.TarFile, name: str) -> Any:
    member = tar.extractfile(f"package/{name}")
    assert member is not None
    topo = json.load(member)
    arcs = decode_arcs(topo)
    geoms = [geometry_to_geojson(g, arcs) for g in topo["objects"]["land"]["geometries"]]
    return unary_union([shape(g).buffer(0) for g in geoms if g])


def polygons(geom: Any) -> list[Polygon]:
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return list(geom.geoms)
    return [g for part in getattr(geom, "geoms", []) for g in polygons(part)]


def main() -> None:
    print("Downloading Natural Earth (world-atlas) …")
    raw = httpx.get(WORLD_ATLAS, timeout=60, follow_redirects=True).content
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as tar:
        world = load(tar, "land-50m.json")
    region_detail = shape(json.loads((ROOT / "backend/airsky/static_data/land.geojson").read_text())["features"][0]["geometry"])

    outside = world.difference(REGION).simplify(0.04, preserve_topology=True)
    inside = region_detail.intersection(REGION).simplify(0.012, preserve_topology=True)
    merged = unary_union([outside.buffer(0), inside.buffer(0)])

    out: list[list[list[int]]] = []
    points = 0
    for poly in polygons(merged):
        if poly.area < 0.04 and not poly.intersects(REGION):
            continue  # specks of island far from the story
        rings = [poly.exterior, *poly.interiors]
        flat_rings = []
        for ring in rings:
            flat: list[int] = []
            for lon, lat in ring.coords:
                flat += [round(lon * 100), round(lat * 100)]
            if len(flat) >= 8:
                flat_rings.append(flat)
                points += len(flat) // 2
        if flat_rings:
            out.append(flat_rings)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"p": out}, separators=(",", ":")))
    print(f"  {OUT.relative_to(ROOT)}: {len(out)} polygons, {points:,} points, {OUT.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
