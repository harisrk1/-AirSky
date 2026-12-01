"""
The detection pipeline: runs every detector for one moment in time.

Live/mock mode calls `run_at(now)` every `detect_interval_s`; replay and
mock back-fill call `run_range(start, end)`, which steps through history in
`jam_step_minutes` steps — so live and historical results are made by
exactly the same code.

Order matters: single-domain detectors first, then the cross-domain
correlator, which looks at the incidents they produced.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Callable

import pandas as pd

from airsky.config import Settings
from airsky.detect import dark_ships, emergency, jamming, rendezvous, spoofing
from airsky.detect.cross_domain import CrossDomainCorrelator
from airsky.incidents import IncidentManager, Observation
from airsky.store.db import Database, to_utc_naive

log = logging.getLogger("airsky.pipeline")


class DetectionPipeline:
    def __init__(self, db: Database, s: Settings, manager: IncidentManager, sea_enabled: bool = True) -> None:
        # sea_enabled=False when the ships are only simulated background (replay mode, or live
        # without an AIS key): we never raise alerts about vessels that don't exist.
        self.sea_enabled = sea_enabled
        self.db = db
        self.s = s
        self.m = manager
        self.jam = jamming.JammingTracker(manager, s)
        self.cross = CrossDomainCorrelator(manager, s)
        self.last_run: float | None = None

    @property
    def step_s(self) -> float:
        return self.s.jam_step_minutes * 60

    # ------------------------------------------------------------- inputs --
    def _air(self, start: float, end: float) -> pd.DataFrame:
        return self.db.df(
            """SELECT epoch(ts) AS t, hex, callsign, lat, lon, alt_baro, alt_geom, nic, nac_p, squawk, on_ground
               FROM aircraft_positions
               WHERE ts > $a AND ts <= $b AND (src_type = 'adsb_icao' OR src_type IS NULL OR src_type = '')""",
            {"a": to_utc_naive(start), "b": to_utc_naive(end)},
        )

    def _sea(self, start: float, end: float) -> pd.DataFrame:
        return self.db.df(
            """SELECT epoch(ts) AS t, mmsi, name, ship_type, lat, lon, sog, cog
               FROM ship_positions WHERE ts > $a AND ts <= $b""",
            {"a": to_utc_naive(start), "b": to_utc_naive(end)},
        )

    def _latest_ships(self, t: float) -> pd.DataFrame:
        return self.db.df(
            """SELECT mmsi, name, lat, lon, sog FROM ship_positions
               WHERE ts > $a AND ts <= $b
               QUALIFY row_number() OVER (PARTITION BY mmsi ORDER BY ts DESC) = 1""",
            {"a": to_utc_naive(t - self.s.emergency_ship_max_age_minutes * 60), "b": to_utc_naive(t)},
        )

    # ---------------------------------------------------------------- run --
    def run_at(self, t: float) -> None:
        """Run all detectors for the moment `t` (epoch seconds)."""
        s = self.s
        since = self.last_run if self.last_run is not None and self.last_run < t else t - self.step_s
        win_start = t - s.jam_window_minutes * 60

        # 6.1 Jamming
        cells = jamming.compute_cells(self.db, win_start, t, s)
        jamming.store_window(self.db, cells, win_start, t)
        self.jam.update(self.db, cells, win_start, t)

        found: list[Observation] = []
        # 6.2 aircraft spoofing + 6.7 emergencies (need a little history before `since` for pairs)
        air = self._air(since - 10 * 60, t)
        found += self._safe("spoof_air", lambda: spoofing.detect_air(air, s, since))
        found += self._safe("emergency", lambda: emergency.detect(air, self._latest_ships(t), s, since))
        if self.sea_enabled:
            # 6.3 ship spoofing
            sea = self._sea(since - 60 * 60, t)
            found += self._safe("spoof_sea", lambda: spoofing.detect_sea(sea, s, since))
            # 6.5 dark ships, 6.6 rendezvous
            found += self._safe("dark_ship", lambda: dark_ships.detect(self.db, s, t, self.m))
            found += self._safe("rendezvous", lambda: rendezvous.detect(self.db, s, t))
        for o in sorted(found, key=lambda o: o.ts):
            self._regroup(o)
            self.m.observe(o, t)

        # 6.4 cross-domain confirmation (uses the incidents above)
        for o in self._safe("cross_domain", lambda: self.cross.run(t)):
            self.m.observe(o, t)

        self.m.sweep(t)
        self.last_run = t

    def _regroup(self, o: Observation) -> None:
        """Aircraft snapping to the same false spot over several runs belong to ONE open incident."""
        if o.type not in ("spoof_air", "spoof_sea"):
            return
        # A ship/aircraft already part of an open "same false spot" incident stays in it
        # (e.g. when its position snaps back from the false spot to the real one).
        ids = {str(e.get("id")) for e in o.entities}
        for inc in self.m.open_of_type(o.type):
            if inc.key.startswith(f"{o.type}:cluster") and ids & {str(e.get("id")) for e in inc.entities}:
                o.key = inc.key
                o.details["grouped"] = True
                for k in ("name", "mmsi", "hex", "callsign"):
                    o.details.pop(k, None)
                return
        if not o.details.get("grouped"):
            return
        from airsky.geo import haversine_km

        lat, lon = o.details.get("spoofed_lat"), o.details.get("spoofed_lon")
        if lat is None or lon is None:
            return
        radius = 2 * (self.s.air_spoof_cluster_km if o.type == "spoof_air" else self.s.sea_spoof_cluster_km)
        for inc in self.m.open_of_type(o.type):
            d = inc.details
            if inc.key.startswith(f"{o.type}:cluster") and d.get("spoofed_lat") is not None and haversine_km(
                    lat, lon, d["spoofed_lat"], d["spoofed_lon"]) <= radius:
                o.key = inc.key
                return

    def _safe(self, name: str, fn: Callable[[], list[Observation]]) -> list[Observation]:
        """One broken detector must never stop the others."""
        try:
            return fn()
        except Exception:
            log.exception("detector %s failed", name)
            return []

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
