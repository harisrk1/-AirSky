"""Shared test fixtures: an in-memory database and helpers to fabricate positions."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timezone

import pandas as pd
import pytest

from airsky.config import Settings
from airsky.geo import h3_cells
from airsky.store.db import AIRCRAFT_COLS, SHIP_COLS, Database

T0 = datetime(2025, 6, 17, 12, 0, tzinfo=timezone.utc).timestamp()


@pytest.fixture
def settings() -> Settings:
    return Settings(mode="mock", db_in_memory=True, _env_file=None)  # type: ignore[call-arg]


@pytest.fixture
def db(settings: Settings) -> Iterator[Database]:
    d = Database(":memory:")
    yield d
    d.close()


def ts(seconds_after_t0: float) -> datetime:
    return datetime.fromtimestamp(T0 + seconds_after_t0, tz=timezone.utc).replace(tzinfo=None)


def add_aircraft(db: Database, rows: list[dict[str, object]], res: int = 4) -> None:
    """Insert aircraft positions. Each row needs t (s after T0), hex, lat, lon; the rest has defaults."""
    full = []
    for r in rows:
        full.append({
            "ts": ts(float(r["t"])), "hex": r["hex"], "callsign": r.get("callsign", str(r["hex"]).upper()),
            "aircraft_type": r.get("type", "A320"), "lat": r["lat"], "lon": r["lon"],
            "alt_baro": r.get("alt_baro", 35000), "alt_geom": r.get("alt_geom", 35400), "gs": r.get("gs", 460.0),
            "track": r.get("track", 90.0), "nic": r.get("nic", 8), "nac_p": r.get("nac_p", 9),
            "squawk": r.get("squawk", "1000"), "src_type": r.get("src_type", "adsb_icao"),
            "on_ground": r.get("on_ground", False), "source": "test",
        })
    df = pd.DataFrame(full)
    df["h3_cell"] = h3_cells(df["lat"].to_numpy(), df["lon"].to_numpy(), res)
    db.insert_df("aircraft_positions", df, AIRCRAFT_COLS)


def add_ships(db: Database, rows: list[dict[str, object]], res: int = 4) -> None:
    full = []
    for r in rows:
        full.append({
            "ts": ts(float(r["t"])), "mmsi": r["mmsi"], "name": r.get("name", f"SHIP {r['mmsi']}"),
            "ship_type": r.get("ship_type", 70), "lat": r["lat"], "lon": r["lon"], "sog": r.get("sog", 12.0),
            "cog": r.get("cog", 90.0), "heading": r.get("heading", 90.0), "source": "test",
        })
    df = pd.DataFrame(full)
    df["h3_cell"] = h3_cells(df["lat"].to_numpy(), df["lon"].to_numpy(), res)
    db.insert_df("ship_positions", df, SHIP_COLS)
