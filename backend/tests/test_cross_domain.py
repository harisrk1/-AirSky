"""Tests for 6.4 — cross-domain confirmation (the signature feature)."""

from __future__ import annotations

import h3

from airsky.config import Settings
from airsky.detect.cross_domain import CrossDomainCorrelator
from airsky.incidents import IncidentManager, Observation
from airsky.store.db import Database
from tests.conftest import T0

JAM = (24.95, 59.9)


def _jam(m: IncidentManager, t: float, at: tuple[float, float] = JAM) -> None:
    cells = list(h3.grid_disk(h3.latlng_to_cell(at[0], at[1], 4), 1))
    m.observe(Observation(type="jamming", key="jamming:x", ts=t, start_ts=t - 900, lat=at[0], lon=at[1],
                          confidence=0.8, reasons=["9 of 12 aircraft degraded"], cells=cells,
                          details={"top_total": 12, "top_degraded": 9},
                          entities=[{"kind": "aircraft", "id": "abc123", "label": "TEST1"}]), t)


def _spoof(m: IncidentManager, t: float, mmsi: int, at: tuple[float, float]) -> None:
    m.observe(Observation(type="spoof_sea", key=f"spoof_sea:{mmsi}", ts=t, start_ts=t, lat=at[0], lon=at[1],
                          confidence=0.7, reasons=["jump"], entities=[{"kind": "ship", "id": mmsi, "label": "S"}],
                          details={"mmsi": mmsi}), t)


def test_air_and_sea_in_same_place_and_time_confirm(db: Database, settings: Settings) -> None:
    m = IncidentManager(db, settings)
    _jam(m, T0)
    _spoof(m, T0 + 600, 1, (25.05, 60.0))   # neighbouring cell, 10 min later
    _spoof(m, T0 + 900, 2, (24.90, 59.85))
    obs = CrossDomainCorrelator(m, settings).run(T0 + 900)
    assert len(obs) == 1
    o = obs[0]
    assert o.type == "cross_domain"
    assert o.confidence > 0.9  # higher than either domain alone
    assert o.details["ships"] == 2 and o.details["air_degraded"] == 9
    assert len(o.related) == 3
    m.observe(o, T0 + 900)
    inc = m.open_of_type("cross_domain")[0]
    assert inc.domain == "both" and "confirmed by both air and sea" in inc.summary


def test_too_far_apart_is_not_confirmed(db: Database, settings: Settings) -> None:
    m = IncidentManager(db, settings)
    _jam(m, T0)
    _spoof(m, T0 + 600, 1, (18.6, 72.4))  # off Mumbai
    assert CrossDomainCorrelator(m, settings).run(T0 + 600) == []


def test_too_far_apart_in_time_is_not_confirmed(db: Database, settings: Settings) -> None:
    m = IncidentManager(db, settings)
    _jam(m, T0)
    _spoof(m, T0 + 3 * 3600, 1, (25.05, 60.0))  # same place, 3 h later
    assert CrossDomainCorrelator(m, settings).run(T0 + 3 * 3600) == []


def test_no_duplicate_events_when_nothing_changes(db: Database, settings: Settings) -> None:
    m = IncidentManager(db, settings)
    _jam(m, T0)
    _spoof(m, T0 + 600, 1, (25.05, 60.0))
    c = CrossDomainCorrelator(m, settings)
    assert len(c.run(T0 + 600)) == 1
    assert c.run(T0 + 660) == []
