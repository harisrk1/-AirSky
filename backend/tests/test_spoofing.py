"""Tests for 6.2 / 6.3 — aircraft and ship spoofing detectors (small fixtures, known answers)."""

from __future__ import annotations

from datetime import UTC, datetime

import pandas as pd

from airsky.config import Settings
from airsky.detect import spoofing
from tests.conftest import T0


def air(rows: list[dict[str, object]]) -> pd.DataFrame:
    base = {"callsign": "TEST1", "alt_baro": 35000, "alt_geom": 35400, "nic": 8, "on_ground": False}
    return pd.DataFrame([{**base, **r, "t": T0 + float(r["t"])} for r in rows])  # type: ignore[arg-type]


def sea(rows: list[dict[str, object]]) -> pd.DataFrame:
    base = {"name": "TEST SHIP", "sog": 12.0}
    return pd.DataFrame([{**base, **r, "t": T0 + float(r["t"])} for r in rows])  # type: ignore[arg-type]


# --------------------------------------------------------------------- aircraft
def test_air_normal_flight_is_clean(settings: Settings) -> None:
    rows = [{"t": 15 * k, "hex": "a1", "lat": 24.0, "lon": 60.0 + 0.03 * k} for k in range(20)]  # ~460 kt
    assert spoofing.detect_air(air(rows), settings, since=T0) == []


def test_air_impossible_jump(settings: Settings) -> None:
    rows = [{"t": 15 * k, "hex": "a1", "lat": 24.0, "lon": 60.0 + 0.03 * k} for k in range(5)]
    rows.append({"t": 75, "hex": "a1", "lat": 26.5, "lon": 60.2, "nic": 0})  # ~150 nm in 15 s
    obs = spoofing.detect_air(air(rows), settings, since=T0)
    assert len(obs) == 1
    o = obs[0]
    assert o.type == "spoof_air" and o.key == "spoof_air:a1"
    assert o.details["max_jump_nm"] > 140 and o.details["max_speed_kt"] > 1200
    assert (o.lat, round(o.lon, 2)) == (24.0, 60.12)  # last plausible position, not the spoofed one
    assert o.confidence >= 0.65  # jump + low NIC


def test_air_single_altitude_glitch_ignored(settings: Settings) -> None:
    hot = [{"t": 15 * k, "hex": "b2", "lat": 24.0, "lon": 60 + 0.03 * k, "alt_geom": 35400} for k in range(6)]
    one = hot + [{"t": 90, "hex": "b2", "lat": 24.0, "lon": 60.2, "alt_geom": 39400, "nic": 2}]
    assert spoofing.detect_air(air(one), settings, since=T0 + 80) == []


def test_air_altitude_offset_shift(settings: Settings) -> None:
    # hot day: GPS altitude is steadily 2,500 ft above baro with healthy NIC → normal, not spoofing
    hot = [{"t": 15 * k, "hex": "b1", "lat": 24.0, "lon": 60 + 0.03 * k, "alt_geom": 37500} for k in range(6)]
    assert spoofing.detect_air(air(hot), settings, since=T0 - 1) == []
    # same offset but with low NIC (plain jamming) → still not spoofing
    jammed = hot + [{"t": 90 + 15 * k, "hex": "b1", "lat": 24.0, "lon": 60.2 + 0.03 * k, "alt_geom": 37500,
                     "nic": 2} for k in range(3)]
    assert spoofing.detect_air(air(jammed), settings, since=T0 + 80) == []
    # the offset suddenly jumps by 3,000 ft while NIC is low → spoofing signal
    spoofed = hot + [{"t": 90 + 15 * k, "hex": "b1", "lat": 24.0, "lon": 60.2 + 0.03 * k, "alt_geom": 40500,
                      "nic": 2} for k in range(3)]
    obs = spoofing.detect_air(air(spoofed), settings, since=T0 + 80)
    assert len(obs) == 1 and obs[0].details["max_alt_diff_ft"] == 3000


def test_air_many_aircraft_same_false_spot(settings: Settings) -> None:
    rows = []
    for i in range(4):
        rows += [{"t": 0, "hex": f"c{i}", "lat": 25.0 + 0.3 * i, "lon": 52.0},
                 {"t": 15, "hex": f"c{i}", "lat": 26.95, "lon": 51.25, "nic": 0}]
    obs = spoofing.detect_air(air(rows), settings, since=T0)
    assert len(obs) == 4
    assert len({o.key for o in obs}) == 1  # one shared "cluster" incident key
    assert all(o.details["cluster_size"] == 4 and o.confidence >= 0.85 for o in obs)


def test_air_only_new_reports_are_judged(settings: Settings) -> None:
    rows = [{"t": 0, "hex": "a1", "lat": 24.0, "lon": 60.0}, {"t": 15, "hex": "a1", "lat": 26.5, "lon": 60.0}]
    assert spoofing.detect_air(air(rows), settings, since=T0 + 60) == []


# ------------------------------------------------------------------------ ships
def test_sea_jump(settings: Settings) -> None:
    rows = [{"t": 60 * k, "mmsi": 1, "lat": 22.0, "lon": 63.0 + 0.004 * k} for k in range(5)]
    rows.append({"t": 300, "mmsi": 1, "lat": 22.5, "lon": 63.0})  # 30 nm in 60 s
    obs = spoofing.detect_sea(sea(rows), settings, since=T0)
    assert len(obs) == 1 and obs[0].details["max_speed_kt"] > 1000
    assert obs[0].lat == 22.0  # true position before the jump


def test_sea_on_land_inland_vs_port(settings: Settings) -> None:
    # 40 km inland in Balochistan → spoofed
    inland = [{"t": 0, "mmsi": 2, "lat": 25.10, "lon": 61.70}, {"t": 7200, "mmsi": 2, "lat": 25.78, "lon": 60.05}]
    obs = spoofing.detect_sea(sea(inland), settings, since=T0)
    assert len(obs) == 1 and obs[0].details["on_land"] and obs[0].details["inland_km"] > 10
    # inside Karachi port (coarse coastline says "land") → NOT spoofing
    port = [{"t": 0, "mmsi": 3, "lat": 24.8400, "lon": 66.9800, "sog": 0.0},
            {"t": 60, "mmsi": 3, "lat": 24.8401, "lon": 66.9801, "sog": 0.0}]
    assert spoofing.detect_sea(sea(port), settings, since=T0) == []


def test_sea_slow_long_gap_is_not_a_jump(settings: Settings) -> None:
    # 40 nm in 4 hours (10 kn) after leaving coverage is fine
    rows = [{"t": 0, "mmsi": 4, "lat": 22.0, "lon": 63.0}, {"t": 4 * 3600, "mmsi": 4, "lat": 22.66, "lon": 63.0}]
    assert spoofing.detect_sea(sea(rows), settings, since=T0) == []


def test_flag_ship_track(settings: Settings) -> None:
    def ts(s):
        return datetime.fromtimestamp(T0 + s, tz=UTC).replace(tzinfo=None)
    rows = [{"ts": ts(0), "lat": 22.0, "lon": 63.0}, {"ts": ts(60), "lat": 22.5, "lon": 63.0},
            {"ts": ts(120), "lat": 25.78, "lon": 60.05}]
    flags = spoofing.flag_ship_track(rows, settings)
    assert flags[0] is None and "jumped" in (flags[1] or "") and "inland" in (flags[2] or "")
