"""
Live AIS from aisstream.io (free WebSocket API; needs an API key from https://aisstream.io).

We subscribe with AIRSKY's bounding box and receive JSON messages.  Position
reports (Class A and B) become rows in `ship_positions`; static data messages
give us ship names and types, which we remember per MMSI.

Robustness: messages are buffered and written every few seconds; on any
disconnect we reconnect with exponential back-off; status changes are reported
to the engine so the UI can show "AIS offline" instead of silently going blank.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

import pandas as pd
import websockets

from airsky.config import Settings
from airsky.geo import h3_cells

log = logging.getLogger("airsky.ais")

POSITION_TYPES = ("PositionReport", "StandardClassBPositionReport", "ExtendedClassBPositionReport")
STATIC_TYPES = ("ShipStaticData", "StaticDataReport")


def subscription(s: Settings) -> dict[str, Any]:
    return {
        "APIKey": s.aisstream_api_key,
        # aisstream wants [[lat_min, lon_min], [lat_max, lon_max]]
        "BoundingBoxes": [[[s.bbox_lat_min, s.bbox_lon_min], [s.bbox_lat_max, s.bbox_lon_max]]],
        "FilterMessageTypes": [*POSITION_TYPES, *STATIC_TYPES],
    }


def _parse_time(meta: dict[str, Any]) -> datetime:
    raw = str(meta.get("time_utc") or "")
    # e.g. "2025-06-17 12:34:56.123456789 +0000 UTC"
    try:
        stamp = raw.split(" +")[0]
        if "." in stamp:
            head, frac = stamp.split(".")
            stamp = f"{head}.{frac[:6]}"
            return datetime.strptime(stamp, "%Y-%m-%d %H:%M:%S.%f")
        return datetime.strptime(stamp, "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return datetime.now(UTC).replace(tzinfo=None)


class ShipRegistry:
    """Remembers names / types from static messages so position rows can carry them."""

    def __init__(self) -> None:
        self.names: dict[int, str] = {}
        self.types: dict[int, int] = {}

    def update(self, mmsi: int, name: str | None = None, ship_type: int | None = None) -> None:
        if name and name.strip():
            self.names[mmsi] = name.strip()
        if ship_type:
            self.types[mmsi] = int(ship_type)


def parse_message(msg: dict[str, Any], reg: ShipRegistry, s: Settings) -> dict[str, Any] | None:
    """One aisstream message → a ship_positions row (or None for static/invalid messages)."""
    mtype = msg.get("MessageType")
    meta = msg.get("MetaData") or msg.get("Metadata") or {}
    body = (msg.get("Message") or {}).get(mtype) or {}
    mmsi = int(meta.get("MMSI") or body.get("UserID") or 0)
    if not mmsi:
        return None
    if mtype in STATIC_TYPES:
        name = body.get("Name") or (body.get("ReportA") or {}).get("Name")
        stype = body.get("Type") or (body.get("ReportB") or {}).get("ShipType")
        reg.update(mmsi, name, stype)
        return None
    if mtype not in POSITION_TYPES:
        return None
    lat = body.get("Latitude", meta.get("latitude"))
    lon = body.get("Longitude", meta.get("longitude"))
    if lat is None or lon is None or not s.in_bbox(float(lat), float(lon)):
        return None
    if abs(float(lat)) > 90 or abs(float(lon)) > 180:  # 91/181 = "not available"
        return None
    reg.update(mmsi, meta.get("ShipName"))
    sog = body.get("Sog")
    cog = body.get("Cog")
    hdg = body.get("TrueHeading")
    return {
        "ts": _parse_time(meta), "mmsi": mmsi, "name": reg.names.get(mmsi, ""), "ship_type": reg.types.get(mmsi),
        "lat": float(lat), "lon": float(lon),
        "sog": None if sog is None or sog >= 102.3 else float(sog),
        "cog": None if cog is None or cog >= 360 else float(cog),
        "heading": None if hdg is None or hdg >= 511 else float(hdg),
        "source": "aisstream",
    }


OnShips = Callable[[pd.DataFrame], Awaitable[None]]
OnStatus = Callable[[str, str], None]


class AisStreamClient:
    def __init__(self, s: Settings, on_ships: OnShips, on_status: OnStatus) -> None:
        self.s = s
        self.on_ships = on_ships
        self.on_status = on_status
        self.reg = ShipRegistry()
        self.buffer: list[dict[str, Any]] = []
        self.received = 0

    async def _flush_loop(self) -> None:
        while True:
            await asyncio.sleep(5)
            if not self.buffer:
                continue
            rows, self.buffer = self.buffer, []
            df = pd.DataFrame(rows)
            df["h3_cell"] = h3_cells(df["lat"].to_numpy(), df["lon"].to_numpy(), self.s.h3_resolution)
            await self.on_ships(df)

    async def run(self) -> None:
        if not self.s.aisstream_api_key:
            self.on_status("disabled", "No AIRSKY_AISSTREAM_API_KEY set")
            return
        flusher = asyncio.create_task(self._flush_loop())
        failures = 0
        try:
            while True:
                try:
                    self.on_status("starting", "connecting to aisstream.io")
                    async with websockets.connect(self.s.aisstream_url, open_timeout=20, ping_interval=30) as ws:
                        await ws.send(json.dumps(subscription(self.s)))
                        failures = 0
                        last_status = 0.0
                        async for raw in ws:
                            msg = json.loads(raw)
                            if "error" in msg:
                                raise RuntimeError(str(msg["error"]))
                            row = parse_message(msg, self.reg, self.s)
                            if row:
                                self.buffer.append(row)
                                self.received += 1
                            if time.time() - last_status > 10:
                                self.on_status("online", f"{self.received:,} positions received")
                                last_status = time.time()
                except asyncio.CancelledError:
                    raise
                except Exception as exc:  # network errors, auth errors, server restarts …
                    failures += 1
                    wait = min(300, 5 * 2 ** min(failures, 6))
                    log.warning("aisstream: %s — reconnecting in %ss", exc, wait)
                    self.on_status("offline" if failures >= 3 else "degraded", f"{type(exc).__name__}: retry in {wait}s")
                    await asyncio.sleep(wait)
        finally:
            flusher.cancel()
