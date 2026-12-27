"""Tests for 6.1 — the jamming (GPS quality) detector."""

from __future__ import annotations

import h3

from airsky.config import Settings
from airsky.detect import jamming
from airsky.incidents import IncidentManager
from airsky.store.db import Database
from tests.conftest import T0, add_aircraft

# Three well-separated H3 cells over the Gulf of Oman / Arabian Sea
A = (25.20, 57.50)
B = (22.00, 63.00)
C = (19.00, 66.00)


def _cell(p: tuple[float, float]) -> str:
    return h3.latlng_to_cell(p[0], p[1], 4)


def _fleet(cell: tuple[float, float], n_ok: int, n_bad: int, prefix: str, t: float = 60) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    for i in range(n_ok + n_bad):
        bad = i < n_bad
        for k in range(3):  # three reports each, all inside the same cell
            rows.append({"t": t + k * 20, "hex": f"{prefix}{i:03d}", "lat": cell[0] + 0.001 * k, "lon": cell[1],
                         "nic": 0 if bad else 8, "nac_p": 0 if bad else 9})
    return rows


def test_level_thresholds(settings: Settings) -> None:
    s = settings
    assert jamming.level_for(0.0, 10, s) == "none"
    assert jamming.level_for(0.019, 10, s) == "none"
    assert jamming.level_for(0.02, 10, s) == "low"
    assert jamming.level_for(0.10, 10, s) == "medium"
    assert jamming.level_for(0.30, 10, s) == "high"
    # too few aircraft is NOT "none" — it is "no_data"
    assert jamming.level_for(0.0, 2, s) == "no_data"
    assert jamming.level_for(1.0, 2, s) == "no_data"


def test_compute_cells_known_answer(db: Database, settings: Settings) -> None:
    add_aircraft(db, _fleet(A, n_ok=2, n_bad=3, prefix="a"))   # 3/5 = 60% → high
    add_aircraft(db, _fleet(B, n_ok=1, n_bad=1, prefix="b"))   # only 2 aircraft → no_data
    add_aircraft(db, _fleet(C, n_ok=10, n_bad=0, prefix="c"))  # 0/10 → none
    df = jamming.compute_cells(db, T0, T0 + 900, settings).set_index("h3_cell")

    a = df.loc[_cell(A)]
    assert (a.total_aircraft, a.degraded_aircraft, a.level) == (5, 3, "high")
    assert df.loc[_cell(B)].level == "no_data"
    assert df.loc[_cell(C)].level == "none"


def test_each_aircraft_counted_once_and_needs_majority(db: Database, settings: Settings) -> None:
    rows = []
    # one aircraft with 30 reports in the cell, all degraded → still counts as ONE aircraft
    rows += [{"t": 60 + k, "hex": "busy", "lat": A[0], "lon": A[1], "nic": 0, "nac_p": 0} for k in range(30)]
    # one aircraft with a single glitch out of four reports → NOT degraded (25% < 50%)
    rows += [{"t": 60 + k * 10, "hex": "glitch", "lat": A[0], "lon": A[1], "nic": 0 if k == 0 else 8,
              "nac_p": 0 if k == 0 else 9} for k in range(4)]
    rows += [{"t": 60, "hex": f"ok{i}", "lat": A[0], "lon": A[1]} for i in range(3)]
    add_aircraft(db, rows)
    a = jamming.compute_cells(db, T0, T0 + 900, settings).set_index("h3_cell").loc[_cell(A)]
    assert a.total_aircraft == 5
    assert a.degraded_aircraft == 1


def test_ignores_mlat_ground_and_window(db: Database, settings: Settings) -> None:
    rows = _fleet(A, n_ok=3, n_bad=0, prefix="ok")
    rows += [{"t": 60, "hex": "mlat1", "lat": A[0], "lon": A[1], "nic": 0, "nac_p": 0, "src_type": "mlat"}]
    rows += [{"t": 60, "hex": "gnd1", "lat": A[0], "lon": A[1], "nic": 0, "nac_p": 0, "on_ground": True}]
    rows += [{"t": 5000, "hex": "late", "lat": A[0], "lon": A[1], "nic": 0, "nac_p": 0}]  # outside window
    add_aircraft(db, rows)
    a = jamming.compute_cells(db, T0, T0 + 900, settings).set_index("h3_cell").loc[_cell(A)]
    assert (a.total_aircraft, a.degraded_aircraft, a.level) == (3, 0, "none")


def test_tracker_opens_and_closes_incident(db: Database, settings: Settings) -> None:
    m = IncidentManager(db, settings)
    tracker = jamming.JammingTracker(m, settings)
    # 3 windows of jamming at A …
    for w in range(3):
        add_aircraft(db, _fleet(A, n_ok=2, n_bad=4, prefix=f"w{w}x", t=w * 900 + 60))
    for w in range(3):
        start, end = T0 + w * 900, T0 + (w + 1) * 900
        tracker.update(db, jamming.compute_cells(db, start, end, settings), start, end)
    opened = m.open_of_type("jamming")
    assert len(opened) == 1
    inc = opened[0]
    assert inc.details["top_degraded"] == 4 and inc.details["top_total"] == 6
    assert inc.confidence > 0.6
    assert "4 of 6 aircraft" in inc.summary
    assert inc.entities and inc.entities[0]["kind"] == "aircraft"
    # … then quiet windows → closed after `jam_close_after_windows`
    for w in range(3, 3 + settings.jam_close_after_windows):
        start, end = T0 + w * 900, T0 + (w + 1) * 900
        tracker.update(db, jamming.compute_cells(db, start, end, settings), start, end)
    assert not m.open_of_type("jamming")
    row = db.rows("SELECT status, type FROM incidents")
    assert row == [{"status": "closed", "type": "jamming"}]


def test_single_bad_aircraft_does_not_raise_alert(db: Database, settings: Settings) -> None:
    m = IncidentManager(db, settings)
    tracker = jamming.JammingTracker(m, settings)
    add_aircraft(db, _fleet(A, n_ok=3, n_bad=1, prefix="z"))  # 25% → medium on the map…
    cells = jamming.compute_cells(db, T0, T0 + 900, settings)
    assert cells.set_index("h3_cell").loc[_cell(A)].level == "medium"
    tracker.update(db, cells, T0, T0 + 900)
    assert not m.open_of_type("jamming")  # …but one aircraft is not enough evidence for an incident


def test_results_do_not_depend_on_set_order() -> None:
    """Python shuffles string-set order per process; cell groups and incident ids must not."""
    import subprocess
    import sys

    from airsky.geo import h3_components
    from airsky.incidents import Observation, incident_id

    code = (
        "import h3; from airsky.geo import h3_components;"
        "c = h3.latlng_to_cell(25.2, 55.3, 4);"
        "cells = sorted(h3.grid_disk(c, 1)) + sorted(h3.grid_disk(h3.latlng_to_cell(24.0, 60.0, 4), 1));"
        "print([sorted(g) for g in h3_components(reversed(cells))])"
    )
    runs = {subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True,
                           env={"PYTHONHASHSEED": str(seed), "PATH": ""}).stdout for seed in (1, 2, 3)}
    assert len(runs) == 1  # the same groups, in the same order, whatever the hash seed

    groups = h3_components(["8443ac7ffffffff", "8442323ffffffff", "8442321ffffffff"])
    assert [min(g) for g in groups] == sorted(min(g) for g in groups)

    obs = Observation(type="jamming", key="jamming:8442323ffffffff:1768470000", ts=1768470900.0,
                      start_ts=1768470000.0, lat=24.7, lon=60.4, confidence=0.9, reasons=[])
    assert incident_id(obs) == incident_id(obs) and incident_id(obs).startswith("jamming-")
