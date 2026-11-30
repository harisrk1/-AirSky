"""
The AIRSKY engine: owns the database, the clock, the data sources and the
detection pipeline, and pushes updates to connected browsers.

Modes
-----
* replay — load downloaded adsb.lol history day(s), run detection over the
  whole period once, then let the UI play it back on the timeline.
* mock   — generate a synthetic sky and sea (with scripted test events),
  back-fill a few hours of history, then keep generating in (simulated) real time.
* live   — poll the public ADS-B APIs and the aisstream.io AIS feed.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from datetime import timezone
from typing import Any

import pandas as pd

from airsky import queries
from airsky.config import Settings
from airsky.detect import jamming
from airsky.detect.pipeline import DetectionPipeline
from airsky.incidents import Incident, IncidentManager
from airsky.ingest import adsb_replay
from airsky.ingest.adsb_client import AdsbPoller, source_specs
from airsky.store.db import AIRCRAFT_COLS, SHIP_COLS, Database

log = logging.getLogger("airsky.engine")


@dataclass
class SourceStatus:
    """Health of one data source, shown in the UI ("source offline" etc.)."""

    name: str
    domain: str                     # air | sea
    state: str = "starting"         # starting | online | degraded | offline | disabled
    detail: str = ""
    last_ok: float | None = None
    synthetic: bool = False
    extra: dict[str, Any] = field(default_factory=dict)

    def set(self, state: str, detail: str = "") -> None:
        self.state, self.detail = state, detail
        if state == "online":
            self.last_ok = time.time()


class Clock:
    """Simulated clock: real time for live mode, scaled time for mock mode."""

    def __init__(self, start_sim: float | None = None, speed: float = 1.0) -> None:
        self.wall0 = time.time()
        self.sim0 = start_sim if start_sim is not None else self.wall0
        self.speed = speed
        self.frozen: float | None = None

    def now(self) -> float:
        if self.frozen is not None:
            return self.frozen
        return self.sim0 + (time.time() - self.wall0) * self.speed

    def freeze(self, t: float) -> None:
        self.frozen = t


class Engine:
    def __init__(self, s: Settings) -> None:
        self.s = s
        self.db = Database(s.db_path)
        self.manager = IncidentManager(self.db, s, synthetic=(s.mode == "mock"))
        self.pipeline = DetectionPipeline(self.db, s, self.manager)
        self.clock = Clock(speed=s.sim_speed if s.mode == "mock" else 1.0)
        self.sources: dict[str, SourceStatus] = {}
        self.progress: dict[str, Any] = {"stage": "starting", "fraction": 0.0}
        self._tasks: list[asyncio.Task[Any]] = []
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self._loop: asyncio.AbstractEventLoop | None = None
        self.manager.subscribe(self._on_incident)

    # ------------------------------------------------------------ lifecycle --
    async def start(self) -> None:
        self._loop = asyncio.get_running_loop()
        if self.s.mode == "replay":
            self._tasks.append(asyncio.create_task(self._run_replay(), name="replay"))
            return
        if self.s.mode == "live":
            self._tasks.append(asyncio.create_task(self._run_live(), name="live"))
        else:
            self._tasks.append(asyncio.create_task(self._run_mock(), name="mock"))
        self._tasks.append(asyncio.create_task(self._push_loop(), name="push"))
        self._tasks.append(asyncio.create_task(self._maintenance_loop(), name="maintenance"))

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        for t in self._tasks:
            try:
                await t
            except (asyncio.CancelledError, Exception):
                pass
        self.db.checkpoint()
        self.db.close()

    # --------------------------------------------------------------- replay --
    async def _run_replay(self) -> None:
        src = self.sources["adsb_history"] = SourceStatus("adsb.lol history", "air")
        files = adsb_replay.replay_files(self.s)
        if not files:
            src.set("offline", "No replay file found. Run: make download-history DATE=2025-06-17")
            self.progress = {"stage": "no data", "fraction": 0.0}
            log.warning("Replay mode but no Parquet files in %s", self.s.replay_dir)
            return
        try:
            self.progress = {"stage": "loading history", "fraction": 0.0}
            for f in files:
                await asyncio.to_thread(adsb_replay.load_file, self.db, f, self.s)
            src.set("online", ", ".join(f.stem.replace("adsb_", "") for f in files))
            src.synthetic = False
            lo, hi = self.data_range()
            if lo is None or hi is None:
                src.set("offline", "Replay file contained no positions in the region")
                return
            self.clock.freeze(hi)
            done = float(self.db.get_meta("processed_until") or 0)
            if done < hi:
                self.progress = {"stage": "detecting", "fraction": 0.0}
                t0 = time.time()

                def prog(f: float) -> None:
                    self.progress = {"stage": "detecting", "fraction": round(f, 3)}

                await asyncio.to_thread(self.pipeline.run_range, max(lo, done), hi, prog)
                self.db.set_meta("processed_until", hi)
                log.info("Replay detection finished in %.1fs", time.time() - t0)
            self.progress = {"stage": "ready", "fraction": 1.0}
            self.broadcast({"type": "status", "status": self.status()})
        except Exception as exc:  # keep the API alive even if replay fails
            log.exception("replay failed")
            src.set("offline", f"Replay failed: {exc}")
            self.progress = {"stage": "error", "fraction": 0.0}

    # ----------------------------------------------------------------- live --
    async def _run_live(self) -> None:
        """Poll the public ADS-B APIs and (if a key is set) the aisstream.io AIS feed."""
        specs = source_specs(self.s)
        for sid in self.s.adsb_sources:
            if sid in specs:
                self.sources[sid] = SourceStatus(specs[sid].name, "air")
        poller = AdsbPoller(self.s, self.ingest_aircraft, self._source_update)
        self._tasks.append(asyncio.create_task(poller.run(), name="adsb-poller"))
        self._start_sea_live()
        self.progress = {"stage": "ready", "fraction": 1.0}
        await self._detect_loop()

    def _start_sea_live(self) -> None:
        """Phase 3 adds the aisstream.io client here."""
        self.sources["ais"] = SourceStatus("AIS", "sea")
        self.sources["ais"].set("disabled", "AIS not configured yet")

    def _source_update(self, sid: str, state: str, detail: str, extra: dict[str, Any]) -> None:
        src = self.sources.get(sid)
        if src is None:
            return
        src.set(state, detail)
        src.extra = extra

    # ----------------------------------------------------------------- mock --
    async def _run_mock(self) -> None:
        """Phase 3 adds the synthetic sky + sea generators."""
        self.progress = {"stage": "ready", "fraction": 1.0}
        await self._detect_loop()

    # --------------------------------------------------------------- shared --
    async def ingest_aircraft(self, df: pd.DataFrame) -> None:
        if not df.empty:
            await asyncio.to_thread(self.db.insert_df, "aircraft_positions", df, AIRCRAFT_COLS)

    async def ingest_ships(self, df: pd.DataFrame) -> None:
        if not df.empty:
            await asyncio.to_thread(self.db.insert_df, "ship_positions", df, SHIP_COLS)

    async def _detect_loop(self) -> None:
        """Run every detector every `detect_interval_s` (simulated) seconds and push jamming updates."""
        speed = max(self.clock.speed, 1e-6)
        while True:
            await asyncio.sleep(self.s.detect_interval_s / speed)
            t = self.now()
            try:
                await asyncio.to_thread(self.pipeline.run_at, t)
                await self._push_jamming(t)
            except Exception:
                log.exception("detection run failed (will retry)")

    async def _push_jamming(self, t: float) -> None:
        if not self._subscribers:
            return
        start = t - self.s.jam_window_minutes * 60
        df = await asyncio.to_thread(jamming.compute_cells, self.db, start, t, self.s)
        cells = [{"h3": r.h3_cell, "total": int(r.total_aircraft), "degraded": int(r.degraded_aircraft),
                  "ratio": round(float(r.ratio), 3), "level": r.level} for r in df.itertuples(index=False)]
        self.broadcast({"type": "jamming", "start": start * 1000, "end": t * 1000, "cells": cells})

    @property
    def live_aircraft_window(self) -> float:
        return max(90.0, self.s.adsb_poll_interval_s * 2) if self.s.mode == "live" else 60.0

    def snapshot(self, t: float) -> dict[str, Any]:
        return {
            "type": "snapshot",
            "at": t * 1000,
            "aircraft": queries.latest_aircraft(self.db, self.s, t, self.live_aircraft_window),
            "ships": queries.latest_ships(self.db, self.s, t, 1800, self.flagged_ships(t)),
        }

    async def _push_loop(self) -> None:
        """Push the live picture (aircraft + ships) to browsers every `push_interval_s` seconds."""
        while True:
            await asyncio.sleep(self.s.push_interval_s)
            if not self._subscribers:
                continue
            try:
                msg = await asyncio.to_thread(self.snapshot, self.now())
                self.broadcast(msg)
                self.broadcast({"type": "status", "status": self.status()})
            except Exception:
                log.exception("snapshot push failed")

    async def _maintenance_loop(self) -> None:
        """Drop raw positions older than the retention window; checkpoint the database."""
        while True:
            await asyncio.sleep(900)
            try:
                cutoff = self.now() - self.s.retention_days * 86400
                await asyncio.to_thread(self.db.prune, cutoff)
                await asyncio.to_thread(self.db.checkpoint)
            except Exception:
                log.exception("maintenance failed")

    def flagged_ships(self, t: float) -> dict[int, str]:
        """MMSI → flag ('spoof' | 'dark' | 'rendezvous') for ships in open incidents."""
        flags: dict[int, str] = {}
        kind = {"spoof_sea": "spoof", "dark_ship": "dark", "rendezvous": "rendezvous", "cross_domain": "spoof"}
        for inc in self.manager.open.values():
            if inc.type in kind:
                for e in inc.entities:
                    if e.get("kind") == "ship":
                        try:
                            flags[int(e["id"])] = kind[inc.type]
                        except (TypeError, ValueError):
                            pass
        return flags

    # ------------------------------------------------------------- queries --
    def data_range(self) -> tuple[float | None, float | None]:
        r = self.db.rows("""
            SELECT min(t0) AS lo, max(t1) AS hi FROM (
                SELECT min(ts) t0, max(ts) t1 FROM aircraft_positions
                UNION ALL SELECT min(ts), max(ts) FROM ship_positions)
        """)[0]
        to_s = (lambda d: d.replace(tzinfo=timezone.utc).timestamp() if d is not None else None)
        return to_s(r["lo"]), to_s(r["hi"])

    def now(self) -> float:
        return self.clock.now()

    def status(self) -> dict[str, Any]:
        lo, hi = self.data_range()
        return {
            "mode": self.s.mode,
            "now": self.now() * 1000,
            "data_start": lo * 1000 if lo else None,
            "data_end": hi * 1000 if hi else None,
            "progress": self.progress,
            "sim_speed": self.clock.speed,
            "sources": [
                {"id": k, "name": v.name, "domain": v.domain, "state": v.state, "detail": v.detail,
                 "last_ok": v.last_ok * 1000 if v.last_ok else None, "synthetic": v.synthetic, **v.extra}
                for k, v in self.sources.items()
            ],
            "open_incidents": len(self.manager.open),
        }

    # ------------------------------------------------------------ push hub --
    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=200)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(q)

    def broadcast(self, msg: dict[str, Any]) -> None:
        """Send a message to every connected browser (thread-safe)."""
        if self._loop is None:
            return

        def _put() -> None:
            for q in list(self._subscribers):
                if q.full():
                    try:
                        q.get_nowait()  # drop the oldest message for slow clients
                    except asyncio.QueueEmpty:
                        pass
                q.put_nowait(msg)

        try:
            if asyncio.get_running_loop() is self._loop:
                _put()
                return
        except RuntimeError:
            pass
        self._loop.call_soon_threadsafe(_put)

    def _on_incident(self, inc: Incident, event: str) -> None:
        # During a big replay back-fill, don't flood browsers with thousands of events.
        if self.progress.get("stage") in ("detecting", "backfill"):
            return
        from airsky.api.serialize import incident_to_json

        self.broadcast({"type": "incident", "event": event, "incident": incident_to_json(inc.to_dict())})
