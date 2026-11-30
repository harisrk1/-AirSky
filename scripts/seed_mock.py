"""
Pre-generate mock-mode data into DuckDB without starting the server.

Useful for demos, CI, or exploring the data in a notebook:

    python scripts/seed_mock.py --hours 8
    duckdb data/airsky_mock.duckdb "SELECT type, count(*) FROM incidents GROUP BY 1"

The server's mock mode does the same thing automatically at start-up.
"""

from __future__ import annotations

import argparse
import math
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from airsky.config import Settings  # noqa: E402
from airsky.detect.pipeline import DetectionPipeline  # noqa: E402
from airsky.incidents import IncidentManager  # noqa: E402
from airsky.ingest.adsb_mock import MockSky  # noqa: E402
from airsky.ingest.ais_mock import MockSea  # noqa: E402
from airsky.store.db import AIRCRAFT_COLS, SHIP_COLS, Database  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--hours", type=float, default=8.0, help="hours of history to generate (default 8)")
    ap.add_argument("--db", default="", help="database file (default data/airsky_mock.duckdb)")
    args = ap.parse_args()

    s = Settings(mode="mock")
    path = args.db or s.db_path
    db = Database(path)
    for table in ("aircraft_positions", "ship_positions", "jamming_cells", "incidents", "meta"):
        db.execute(f"DELETE FROM {table}")
    end = time.time()
    t0 = math.floor((end - args.hours * 3600) / 60) * 60
    sky = MockSky(t0, s.mock_seed, s.mock_aircraft)
    sea = MockSea(t0, s.mock_seed, s.mock_ships)
    print(f"Generating {args.hours:g} h of synthetic sky + sea into {path} …")
    t = t0
    while t < end:
        b = min(end, t + 3600)
        db.insert_df("aircraft_positions", sky.reports(t, b, s.h3_resolution, s.bbox), AIRCRAFT_COLS)
        db.insert_df("ship_positions", sea.reports(t, b, s.h3_resolution, s.bbox), SHIP_COLS)
        t = b
    print("Running detectors …")
    m = IncidentManager(db, s, synthetic=True)
    DetectionPipeline(db, s, m).run_range(t0, end)
    db.set_meta("mock_t0", t0)
    rows = db.rows("SELECT type, count(*) AS n FROM incidents GROUP BY 1 ORDER BY 2 DESC")
    for r in rows:
        print(f"  {r['type']:<13} {r['n']}")
    if not rows:
        print("  no incidents yet — the scripted events need ~4-8 h of history (try --hours 8)")
    db.checkpoint()
    db.close()


if __name__ == "__main__":
    main()
