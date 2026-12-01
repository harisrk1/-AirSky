"""
End-to-end: the synthetic world with its scripted events, through the whole
detection pipeline.  This is the Phase 4 acceptance test — mock air jamming
plus mock ship spoofing in the same area and time must produce a
"Confirmed by air & sea" incident, and the negative controls must not.
"""

from __future__ import annotations

import json

import pytest

from airsky.config import Settings
from airsky.detect.pipeline import DetectionPipeline
from airsky.geo import haversine_km
from airsky.incidents import IncidentManager
from airsky.ingest import mock_world as W
from airsky.ingest.adsb_mock import MockSky
from airsky.ingest.ais_mock import MockSea
from airsky.store.db import AIRCRAFT_COLS, SHIP_COLS, Database

T0 = 1_800_000_000.0
H = 3600.0


@pytest.fixture(scope="module")
def world() -> tuple[Database, list[dict[str, object]]]:
    s = Settings(mode="mock", db_in_memory=True, _env_file=None)  # type: ignore[call-arg]
    db = Database(":memory:")
    sky, sea = MockSky(T0, 7, 130), MockSea(T0, 7, 170)
    end = T0 + 8.5 * H
    t = T0
    while t < end:
        b = min(end, t + H)
        db.insert_df("aircraft_positions", sky.reports(t, b, bbox=s.bbox), AIRCRAFT_COLS)
        db.insert_df("ship_positions", sea.reports(t, b, bbox=s.bbox), SHIP_COLS)
        t = b
    m = IncidentManager(db, s, synthetic=True)
    DetectionPipeline(db, s, m).run_range(T0, end)
    rows = db.rows("SELECT * FROM incidents")
    for r in rows:
        r["details"] = json.loads(r["details_json"])
        r["entities"] = json.loads(r["entities_json"])
        r["start"] = r["start_ts"].timestamp() - 0  # naive UTC
    return db, rows


def _of(rows: list[dict[str, object]], kind: str) -> list[dict[str, object]]:
    return [r for r in rows if r["type"] == kind]


def test_cross_domain_confirmed_in_gulf_of_oman(world: tuple[Database, list[dict[str, object]]]) -> None:
    _, rows = world
    cross = _of(rows, "cross_domain")
    assert len(cross) == 1, [r["title"] for r in cross]
    c = cross[0]
    e = W.EVENTS["cross"]
    assert haversine_km(c["lat"], c["lon"], e.lat, e.lon) < 250  # type: ignore[arg-type]
    assert c["confidence"] >= 0.9  # type: ignore[operator]
    assert c["domain"] == "both"
    assert c["details"]["ships"] >= 3  # type: ignore[index]
    assert "confirmed by both air and sea" in str(c["summary"])


def test_sea_only_spoofing_is_not_cross_domain(world: tuple[Database, list[dict[str, object]]]) -> None:
    _, rows = world
    e = W.EVENTS["sea_only"]
    near_mumbai = [r for r in _of(rows, "spoof_sea") if haversine_km(r["lat"], r["lon"], e.lat, e.lon) < 120]  # type: ignore[arg-type]
    assert near_mumbai, "the sea-only spoofing event should still be detected"
    assert not [r for r in _of(rows, "cross_domain") if haversine_km(r["lat"], r["lon"], e.lat, e.lon) < 300]  # type: ignore[arg-type]


def test_dark_ship_is_the_scripted_one_only(world: tuple[Database, list[dict[str, object]]]) -> None:
    _, rows = world
    dark = _of(rows, "dark_ship")
    assert [r["details"]["name"] for r in dark] == ["NOOR STAR"]  # type: ignore[index]
    assert "reappeared" in str(dark[0]["summary"])


def test_rendezvous_pair(world: tuple[Database, list[dict[str, object]]]) -> None:
    _, rows = world
    rdv = _of(rows, "rendezvous")
    assert len(rdv) == 1
    assert {rdv[0]["details"]["name_a"], rdv[0]["details"]["name_b"]} == {"ARABIAN DAWN", "KHALIJ STAR"}  # type: ignore[index]


def test_air_spoofing_events(world: tuple[Database, list[dict[str, object]]]) -> None:
    _, rows = world
    air = _of(rows, "spoof_air")
    labels = " | ".join(str(r["title"]) for r in air)
    assert "XMK302" in labels  # the single aircraft position jump
    cluster = [r for r in air if "one false spot" in str(r["title"])]
    assert len(cluster) == 1 and len(cluster[0]["entities"]) >= 3  # type: ignore[arg-type]


def test_emergency_with_nearest_ships(world: tuple[Database, list[dict[str, object]]]) -> None:
    _, rows = world
    em = _of(rows, "emergency")
    assert len(em) == 1
    assert em[0]["details"]["squawk"] == "7700"  # type: ignore[index]
    assert len(em[0]["details"]["nearest_ships"]) == 5  # type: ignore[index]


def test_synthetic_ships_stay_at_sea_outside_events(world: tuple[Database, list[dict[str, object]]]) -> None:
    from airsky import places

    db, _ = world
    df = db.df("SELECT epoch(ts) AS t, lat, lon FROM ship_positions")
    off = (df["t"] - T0) % W.CYCLE_S
    quiet = df[(off < W.EVENTS["cross"].start - 600) & ~off.between(W.EVENTS["sea_only"].start, W.EVENTS["sea_only"].end)]
    inland = [places.distance_to_coast_km(a, b) for a, b in zip(quiet.lat, quiet.lon, strict=True)
              if places.is_on_land(a, b)]
    assert max(inland or [0]) < 2.0  # never deep inland (the spoof detector's threshold)


@pytest.mark.parametrize("t0", [1_800_021_337.0])
def test_dark_ships_do_not_depend_on_start_time(t0: float) -> None:
    """Ship positions shift with the start time; only the scripted tanker may ever be 'dark'.
    (This start time used to produce a false alarm from a ship sailing out of range.)"""
    s = Settings(mode="mock", db_in_memory=True, _env_file=None)  # type: ignore[call-arg]
    db = Database(":memory:")
    sea = MockSea(t0, 7, 220)
    db.insert_df("ship_positions", sea.reports(t0, t0 + 8.5 * H, bbox=s.bbox), SHIP_COLS)
    m = IncidentManager(db, s, synthetic=True)
    DetectionPipeline(db, s, m).run_range(t0, t0 + 8.5 * H)
    dark = [json.loads(r["details_json"])["name"] for r in db.rows("SELECT details_json FROM incidents WHERE type = 'dark_ship'")]
    assert dark == ["NOOR STAR"]
