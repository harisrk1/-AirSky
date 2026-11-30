"""
DuckDB storage.

DuckDB is an in-process analytical database (think "SQLite for analytics"):
no server to run, very fast GROUP BYs over millions of positions, and it can
read Parquet files directly.  AIRSKY keeps everything in one file,
`data/airsky_<mode>.duckdb` (one file per mode, so real and simulated data never mix).

All timestamps are stored as UTC `TIMESTAMP`s.  The API converts them to epoch
milliseconds and the UI shows them in Pakistan time (PKT, UTC+5).
"""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import duckdb
import pandas as pd

log = logging.getLogger("airsky.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS aircraft_positions (
    ts            TIMESTAMP NOT NULL,   -- UTC
    hex           VARCHAR   NOT NULL,   -- ICAO 24-bit address
    callsign      VARCHAR,
    aircraft_type VARCHAR,
    lat           DOUBLE    NOT NULL,
    lon           DOUBLE    NOT NULL,
    alt_baro      INTEGER,              -- feet (pressure altitude)
    alt_geom      INTEGER,              -- feet (GPS altitude)
    gs            REAL,                 -- knots
    track         REAL,                 -- degrees
    nic           TINYINT,              -- Navigation Integrity Category 0-11
    nac_p         TINYINT,              -- Navigation Accuracy Category (position) 0-11
    squawk        VARCHAR,
    src_type      VARCHAR,              -- adsb_icao, mlat, ...
    on_ground     BOOLEAN,
    h3_cell       VARCHAR,
    source        VARCHAR               -- adsblol, adsbfi, history, mock ...
);

CREATE TABLE IF NOT EXISTS ship_positions (
    ts        TIMESTAMP NOT NULL,
    mmsi      BIGINT    NOT NULL,
    name      VARCHAR,
    ship_type INTEGER,                  -- AIS ship type code (70-79 cargo, 80-89 tanker, ...)
    lat       DOUBLE    NOT NULL,
    lon       DOUBLE    NOT NULL,
    sog       REAL,                     -- speed over ground, knots
    cog       REAL,                     -- course over ground, degrees
    heading   REAL,
    h3_cell   VARCHAR,
    source    VARCHAR
);

CREATE TABLE IF NOT EXISTS jamming_cells (
    window_start      TIMESTAMP NOT NULL,
    window_end        TIMESTAMP NOT NULL,
    h3_cell           VARCHAR   NOT NULL,
    total_aircraft    INTEGER,
    degraded_aircraft INTEGER,
    ratio             DOUBLE,
    level             VARCHAR             -- none | low | medium | high | no_data
);

CREATE TABLE IF NOT EXISTS incidents (
    id            VARCHAR PRIMARY KEY,
    type          VARCHAR NOT NULL,       -- jamming | spoof_air | spoof_sea | cross_domain | dark_ship | rendezvous | emergency
    domain        VARCHAR NOT NULL,       -- air | sea | both
    status        VARCHAR NOT NULL,       -- open | closed
    start_ts      TIMESTAMP NOT NULL,
    end_ts        TIMESTAMP NOT NULL,
    updated_ts    TIMESTAMP NOT NULL,
    lat           DOUBLE,
    lon           DOUBLE,
    h3_cell       VARCHAR,
    confidence    DOUBLE,
    title         VARCHAR,
    summary       VARCHAR,
    reasons_json  VARCHAR,
    entities_json VARCHAR,
    cells_json    VARCHAR,
    related_json  VARCHAR,
    details_json  VARCHAR,
    key           VARCHAR,
    synthetic     BOOLEAN DEFAULT FALSE   -- produced from mock (simulated) data
);

CREATE TABLE IF NOT EXISTS meta (
    k VARCHAR PRIMARY KEY,
    v VARCHAR
);
"""

INDEXES = """
CREATE INDEX IF NOT EXISTS idx_air_ts ON aircraft_positions(ts);
CREATE INDEX IF NOT EXISTS idx_ship_ts ON ship_positions(ts);
CREATE INDEX IF NOT EXISTS idx_jam_end ON jamming_cells(window_end);
"""

AIRCRAFT_COLS = [
    "ts", "hex", "callsign", "aircraft_type", "lat", "lon", "alt_baro", "alt_geom", "gs", "track",
    "nic", "nac_p", "squawk", "src_type", "on_ground", "h3_cell", "source",
]
SHIP_COLS = ["ts", "mmsi", "name", "ship_type", "lat", "lon", "sog", "cog", "heading", "h3_cell", "source"]
JAM_COLS = ["window_start", "window_end", "h3_cell", "total_aircraft", "degraded_aircraft", "ratio", "level"]


def to_utc_naive(t: float | datetime) -> datetime:
    """Epoch seconds (or aware datetime) → naive UTC datetime, as DuckDB TIMESTAMP expects."""
    if isinstance(t, datetime):
        return t.astimezone(UTC).replace(tzinfo=None) if t.tzinfo else t
    return datetime.fromtimestamp(float(t), tz=UTC).replace(tzinfo=None)


class Database:
    """A thread-safe wrapper around one DuckDB connection."""

    def __init__(self, path: str) -> None:
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self._con = duckdb.connect(path)
        self._lock = threading.RLock()
        with self._lock:
            self._con.execute("SET TimeZone = 'UTC'")
            self._con.execute(SCHEMA)
            self._con.execute(INDEXES)
        log.info("DuckDB ready at %s", path)

    # -------------------------------------------------------------- basics --
    def execute(self, sql: str, params: Sequence[Any] | dict[str, Any] | None = None) -> None:
        with self._lock:
            self._con.execute(sql, params or [])

    def df(self, sql: str, params: Sequence[Any] | dict[str, Any] | None = None) -> pd.DataFrame:
        """Run a query and return a pandas DataFrame."""
        with self._lock:
            return self._con.execute(sql, params or []).df()

    def rows(self, sql: str, params: Sequence[Any] | dict[str, Any] | None = None) -> list[dict[str, Any]]:
        with self._lock:
            cur = self._con.execute(sql, params or [])
            cols = [d[0] for d in cur.description or []]
            return [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]

    def scalar(self, sql: str, params: Sequence[Any] | dict[str, Any] | None = None) -> Any:
        with self._lock:
            r = self._con.execute(sql, params or []).fetchone()
            return r[0] if r else None

    def insert_df(self, table: str, df: pd.DataFrame, columns: list[str]) -> int:
        """Append a DataFrame (missing columns are filled with NULL)."""
        if df.empty:
            return 0
        frame = df.reindex(columns=columns)
        with self._lock:
            self._con.register("_incoming", frame)
            try:
                self._con.execute(f"INSERT INTO {table} ({', '.join(columns)}) SELECT {', '.join(columns)} FROM _incoming")
            finally:
                self._con.unregister("_incoming")
        return len(frame)

    def insert_parquet(self, table: str, path: Path, select_sql: str) -> int:
        """Bulk-load a Parquet file with a custom SELECT (used by replay mode)."""
        with self._lock:
            before = self._con.execute(f"SELECT count(*) FROM {table}").fetchone()[0]  # type: ignore[index]
            self._con.execute(f"INSERT INTO {table} {select_sql.format(path=str(path))}")
            after = self._con.execute(f"SELECT count(*) FROM {table}").fetchone()[0]  # type: ignore[index]
        return int(after - before)

    # ---------------------------------------------------------------- meta --
    def get_meta(self, key: str, default: str | None = None) -> str | None:
        v = self.scalar("SELECT v FROM meta WHERE k = ?", [key])
        return default if v is None else str(v)

    def set_meta(self, key: str, value: Any) -> None:
        self.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", [key, str(value)])

    # ----------------------------------------------------------- incidents --
    def upsert_incident(self, inc: dict[str, Any]) -> None:
        row = {
            **inc,
            "start_ts": to_utc_naive(inc["start_ts"]),
            "end_ts": to_utc_naive(inc["end_ts"]),
            "updated_ts": to_utc_naive(inc["updated_ts"]),
            "reasons_json": json.dumps(inc.get("reasons", [])),
            "entities_json": json.dumps(inc.get("entities", [])),
            "cells_json": json.dumps(sorted(inc.get("cells", []))),
            "related_json": json.dumps(inc.get("related", [])),
            "details_json": json.dumps(inc.get("details", {}), default=str),
        }
        cols = ["id", "type", "domain", "status", "start_ts", "end_ts", "updated_ts", "lat", "lon", "h3_cell",
                "confidence", "title", "summary", "reasons_json", "entities_json", "cells_json", "related_json",
                "details_json", "key", "synthetic"]
        with self._lock:
            self._con.execute(
                f"INSERT OR REPLACE INTO incidents ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                [row.get(c) for c in cols],
            )

    # ------------------------------------------------------------- upkeep --
    def prune(self, older_than: float) -> None:
        """Delete raw positions older than the given epoch time (incidents are kept forever)."""
        cutoff = to_utc_naive(older_than)
        with self._lock:
            self._con.execute("DELETE FROM aircraft_positions WHERE ts < ?", [cutoff])
            self._con.execute("DELETE FROM ship_positions WHERE ts < ?", [cutoff])
            self._con.execute("DELETE FROM jamming_cells WHERE window_end < ?", [cutoff])

    def checkpoint(self) -> None:
        with self._lock:
            self._con.execute("CHECKPOINT")

    def close(self) -> None:
        with self._lock:
            self._con.close()
