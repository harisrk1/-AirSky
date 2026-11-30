"""
Replay ingest: load a downloaded adsb.lol history day into DuckDB.

`scripts/download_history.py` produces `data/replay/adsb_<date>.parquet`.
This module bulk-loads it (once — it remembers what it loaded) and adds the
H3 cell for every position.
"""

from __future__ import annotations

import logging
from pathlib import Path

import pandas as pd
import pyarrow.parquet as pq

from airsky.config import Settings
from airsky.geo import clean_callsign, h3_cells
from airsky.store.db import AIRCRAFT_COLS, Database

log = logging.getLogger("airsky.replay")


def replay_files(s: Settings) -> list[Path]:
    if s.replay_file:
        p = Path(s.replay_file)
        p = p if p.is_absolute() else s.data_path.parent / p if not p.exists() else p
        return [p] if p.exists() else []
    if not s.replay_dir.exists():
        return []
    files = sorted(s.replay_dir.glob("adsb_*.parquet"))
    sample = s.data_path / "samples"
    if not files and sample.exists():
        files = sorted(sample.glob("adsb_*.parquet"))
    return files


def load_file(db: Database, path: Path, s: Settings, batch_rows: int = 400_000) -> int:
    """Load one Parquet file into aircraft_positions (idempotent)."""
    marker = f"replay_loaded:{path.name}"
    if db.get_meta(marker):
        log.info("%s already loaded", path.name)
        return 0
    log.info("Loading %s into DuckDB …", path.name)
    total = 0
    pf = pq.ParquetFile(path)
    for batch in pf.iter_batches(batch_size=batch_rows):
        df: pd.DataFrame = batch.to_pandas()
        df = df[(df.lat.between(s.bbox_lat_min, s.bbox_lat_max)) & (df.lon.between(s.bbox_lon_min, s.bbox_lon_max))]
        if df.empty:
            continue
        df["h3_cell"] = h3_cells(df["lat"].to_numpy(), df["lon"].to_numpy(), s.h3_resolution)
        df["source"] = "history"
        df["callsign"] = [clean_callsign(c) for c in df["callsign"]]
        df["ts"] = pd.to_datetime(df["ts"]).dt.tz_localize(None) if hasattr(df["ts"].dt, "tz") else df["ts"]
        total += db.insert_df("aircraft_positions", df, AIRCRAFT_COLS)
    db.set_meta(marker, total)
    log.info("Loaded %s positions from %s", f"{total:,}", path.name)
    return total
