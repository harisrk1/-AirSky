"""Tests for 6.5 dark ships, 6.6 rendezvous and 6.7 emergencies over water."""

from __future__ import annotations

import pandas as pd

from airsky.config import Settings
from airsky.detect import dark_ships, emergency, rendezvous
from airsky.incidents import IncidentManager
from airsky.store.db import Database
from tests.conftest import T0, add_ships

KARACHI_OFF = (24.675, 66.72)  # ~30 km SW of Karachi, inside good AIS coverage


def _traffic(db: Database, centre: tuple[float, float], start: float, end: float, n: int = 4) -> None:
    """Other ships steadily received around a point (= good coverage)."""
    rows = []
    for i in range(n):
        for k in range(int(start), int(end), 120):
            rows.append({"t": k, "mmsi": 900 + i, "lat": centre[0] + 0.03 * (i - 1.5), "lon": centre[1] - 0.05 * i,
                         "sog": 10.0})
    add_ships(db, rows)


# ------------------------------------------------------------------- dark ships
def test_dark_ship_in_good_coverage(db: Database, settings: Settings) -> None:
    add_ships(db, [{"t": 60 * k, "mmsi": 1, "lat": KARACHI_OFF[0], "lon": KARACHI_OFF[1] - 0.001 * k, "sog": 3.0,
                    "cog": 270.0} for k in range(120)])  # 2 h of steady reports, then silence
    _traffic(db, KARACHI_OFF, 0, 6 * 3600)
    m = IncidentManager(db, settings)
    t = T0 + 7200 + 2.5 * 3600
    obs = dark_ships.detect(db, settings, t, m)
    assert [o.type for o in obs] == ["dark_ship"]
    assert obs[0].details["mmsi"] == 1 and obs[0].details["nearby_ships"] >= 2
    assert abs(obs[0].start_ts - (T0 + 119 * 60)) < 1


def test_silence_in_coverage_gap_is_not_flagged(db: Database, settings: Settings) -> None:
    far = (15.0, 62.0)  # middle of the Arabian Sea: nobody else is heard there
    add_ships(db, [{"t": 60 * k, "mmsi": 2, "lat": far[0], "lon": far[1] + 0.003 * k} for k in range(120)])
    assert dark_ships.detect(db, settings, T0 + 7200 + 3 * 3600, IncidentManager(db, settings)) == []


def test_fading_reception_is_not_flagged(db: Database, settings: Settings) -> None:
    # reports get sparse before the silence (sailing out of range) → coverage gap
    times = list(range(0, 3600, 60)) + list(range(3600, 7200, 420))
    add_ships(db, [{"t": t, "mmsi": 3, "lat": KARACHI_OFF[0], "lon": KARACHI_OFF[1] - 0.0002 * t / 60}
                   for t in times])
    _traffic(db, KARACHI_OFF, 0, 6 * 3600)
    assert dark_ships.detect(db, settings, T0 + 7200 + 3 * 3600, IncidentManager(db, settings)) == []


def test_gradually_thinning_reception_is_not_flagged(db: Database, settings: Settings) -> None:
    # steady for 2 h, then messages thin out over the last half hour (sailing into the fringe of range)
    times = list(range(0, 5400, 60)) + [5400 + x for x in (120, 240, 540, 840, 960, 1140, 1200, 1380, 1560, 1740)]
    add_ships(db, [{"t": t, "mmsi": 4, "lat": KARACHI_OFF[0], "lon": KARACHI_OFF[1] - 0.0002 * t / 60, "sog": 14.0,
                    "cog": 260.0} for t in times])
    _traffic(db, KARACHI_OFF, 0, 6 * 3600)
    assert dark_ships.detect(db, settings, T0 + 7200 + 2.5 * 3600, IncidentManager(db, settings)) == []


def test_dark_ship_reappears_and_closes(db: Database, settings: Settings) -> None:
    add_ships(db, [{"t": 60 * k, "mmsi": 1, "lat": KARACHI_OFF[0], "lon": KARACHI_OFF[1], "sog": 0.5}
                   for k in range(120)])
    _traffic(db, KARACHI_OFF, 0, 8 * 3600)
    m = IncidentManager(db, settings)
    t = T0 + 7200 + 2.5 * 3600
    for o in dark_ships.detect(db, settings, t, m):
        m.observe(o, t)
    assert len(m.open_of_type("dark_ship")) == 1
    add_ships(db, [{"t": 7200 + 3 * 3600, "mmsi": 1, "lat": 24.40, "lon": 66.30}])
    t2 = T0 + 7200 + 3.2 * 3600
    for o in dark_ships.detect(db, settings, t2, m):
        m.observe(o, t2)
    assert not m.open_of_type("dark_ship")
    inc = db.rows("SELECT summary, details_json FROM incidents")[0]
    assert "reappeared" in inc["summary"]


# ------------------------------------------------------------------- rendezvous
def _pair(db: Database, at: tuple[float, float], minutes: int, types: tuple[int, int] = (80, 70)) -> None:
    rows = []
    for k in range(0, minutes * 60, 60):
        rows.append({"t": k, "mmsi": 11, "lat": at[0], "lon": at[1], "sog": 0.8, "ship_type": types[0]})
        rows.append({"t": k + 20, "mmsi": 12, "lat": at[0] + 0.0015, "lon": at[1] + 0.001, "sog": 1.1,
                     "ship_type": types[1]})
    add_ships(db, rows)


OFFSHORE = (24.72, 64.45)  # ~27 nm off Ormara


def test_rendezvous_offshore(db: Database, settings: Settings) -> None:
    _pair(db, OFFSHORE, 80)
    obs = rendezvous.detect(db, settings, T0 + 80 * 60)
    assert len(obs) == 1
    d = obs[0].details
    assert {d["mmsi_a"], d["mmsi_b"]} == {11, 12} and d["max_distance_m"] < 500 and d["offshore_nm"] > 20


def test_rendezvous_needs_an_hour(db: Database, settings: Settings) -> None:
    _pair(db, OFFSHORE, 40)
    assert rendezvous.detect(db, settings, T0 + 40 * 60) == []


def test_rendezvous_near_coast_or_anchorage_ignored(db: Database, settings: Settings) -> None:
    _pair(db, (25.15, 56.45), 90)  # Fujairah anchorage
    assert rendezvous.detect(db, settings, T0 + 90 * 60) == []


def test_fishing_pair_ignored(db: Database, settings: Settings) -> None:
    _pair(db, OFFSHORE, 90, types=(30, 30))
    assert rendezvous.detect(db, settings, T0 + 90 * 60) == []


# -------------------------------------------------------------------- emergency
def test_emergency_over_water_lists_nearest_ships(settings: Settings) -> None:
    air = pd.DataFrame([{"t": T0 + 15 * k, "hex": "e1", "callsign": "TEST77", "lat": 24.75, "lon": 63.3,
                         "alt_baro": 24000, "squawk": "7700", "on_ground": False} for k in range(4)])
    ships = pd.DataFrame([
        {"mmsi": 1, "name": "FAR", "lat": 23.0, "lon": 63.3, "sog": 10.0},
        {"mmsi": 2, "name": "NEAR", "lat": 24.80, "lon": 63.35, "sog": 12.0},
        {"mmsi": 3, "name": "MID", "lat": 24.40, "lon": 63.3, "sog": 9.0},
    ])
    obs = emergency.detect(air, ships, settings, since=T0 - 1)
    assert len(obs) == 1
    near = obs[0].details["nearest_ships"]
    assert [s["name"] for s in near] == ["NEAR", "MID", "FAR"]
    assert near[0]["compass"] in ("NE", "ENE", "NNE")
    assert obs[0].confidence >= 0.9


def test_emergency_over_land_ignored(settings: Settings) -> None:
    air = pd.DataFrame([{"t": T0, "hex": "e2", "callsign": "X", "lat": 30.0, "lon": 70.0, "alt_baro": 9000,
                         "squawk": "7700", "on_ground": False}])
    assert emergency.detect(air, pd.DataFrame(columns=["mmsi", "name", "lat", "lon", "sog"]), settings, T0 - 1) == []


def test_emergency_reasons_do_not_pile_up(db: Database, settings: Settings) -> None:
    """Each update replaces 'Nearest ship: …' instead of adding another line."""
    from airsky.incidents import IncidentManager

    m = IncidentManager(db, settings)
    for k, (name, lat) in enumerate([("NEAR", 24.80), ("OTHER", 24.70), ("THIRD", 24.60)]):
        air = pd.DataFrame([{"t": T0 + 60 * k, "hex": "e1", "callsign": "T77", "lat": 24.75, "lon": 63.3,
                             "alt_baro": 24000, "squawk": "7700", "on_ground": False}])
        ships = pd.DataFrame([{"mmsi": 10 + k, "name": name, "lat": lat, "lon": 63.31, "sog": 9.0}])
        for o in emergency.detect(air, ships, settings, since=T0 + 60 * k - 1):
            m.observe(o, T0 + 60 * k)
    inc = m.open_of_type("emergency")[0]
    assert sum(r.startswith("Nearest ship") for r in inc.reasons) == 1
    assert "THIRD" in " ".join(inc.reasons)
