"""
The detection pipeline: runs every detector for one moment in time.

Live/mock mode calls `run_at(now)` every `detect_interval_s`; replay and
mock back-fill call `run_range(start, end)`, which steps through history in
the same `jam_step_minutes` steps — so live and historical results are made by
exactly the same code.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Callable

from airsky.config import Settings
from airsky.detect import jamming
from airsky.incidents import IncidentManager
from airsky.store.db import Database

log = logging.getLogger("airsky.pipeline")


class DetectionPipeline:
    def __init__(self, db: Database, s: Settings, manager: IncidentManager) -> None:
        self.db = db
        self.s = s
        self.m = manager
        self.jam = jamming.JammingTracker(manager, s)
        self.last_run: float | None = None

    @property
    def step_s(self) -> float:
        return self.s.jam_step_minutes * 60

    def run_at(self, t: float) -> None:
        """Run all detectors for the moment `t` (epoch seconds)."""
        s = self.s
        win_start = t - s.jam_window_minutes * 60

        # 6.1 Jamming
        cells = jamming.compute_cells(self.db, win_start, t, s)
        jamming.store_window(self.db, cells, win_start, t)
        self.jam.update(self.db, cells, win_start, t)

        self.m.sweep(t)
        self.last_run = t

    def run_range(self, start: float, end: float, progress: Callable[[float], None] | None = None) -> None:
        """Step through [start, end] (used for replay days and mock back-fill)."""
        step = self.step_s
        t = math.ceil((start + self.s.jam_window_minutes * 60) / step) * step
        n_steps = max(1, int((end - t) / step) + 1)
        i = 0
        while t <= end:
            self.run_at(t)
            i += 1
            if progress and i % 6 == 0:
                progress(min(1.0, i / n_steps))
            t += step
        if progress:
            progress(1.0)
