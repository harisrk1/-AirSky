"""
Live ADS-B polling from free public APIs (ADS-B Exchange "v2" JSON format).

Sources, in order of preference (configurable with AIRSKY_ADSB_SOURCES):
  * adsb.lol      — primary. Free; 500 requests/day per IP without a key,
                    7,200/day with a free feeder key (AIRSKY_ADSBLOL_API_KEY).
  * adsb.fi       — fallback. Free for non-commercial use, ~1 request/second.
  * airplanes.live — optional (now asks users to contact them for access).

Being a good citizen
--------------------
* Every source has a *budget*: adsb.lol's daily quota is spread evenly over the
  day (and we also read its `x-ratelimit-remaining` header); adsb.fi gets a
  minimum gap between requests.
* HTTP 429 → we honour `Retry-After`.  Other errors → exponential back-off.
* If one source is unavailable the poller simply uses the next one; if all are
  down the UI shows "source offline" and the app keeps running.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import httpx
import pandas as pd

from airsky import __version__
from airsky.config import Settings
from airsky.geo import clean_callsign, h3_cells

log = logging.getLogger("airsky.adsb")

DB_FLAG_PIA = 4
DB_FLAG_LADD = 8
USER_AGENT = f"AIRSKY/{__version__} (open-source sky & sea awareness demo)"


@dataclass
class SourceSpec:
    id: str
    name: str
    url: str                   # format string with {lat} {lon} {dist}
    min_interval_s: float      # never call more often than this
    daily_budget: int | None   # None = no daily cap


def source_specs(s: Settings) -> dict[str, SourceSpec]:
    return {
        "adsblol": SourceSpec(
            "adsblol", "adsb.lol", "https://api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/{dist}",
            min_interval_s=1.0, daily_budget=s.adsblol_daily_budget,
        ),
        "adsbfi": SourceSpec(
            "adsbfi", "adsb.fi", "https://opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{dist}",
            min_interval_s=s.adsbfi_min_interval_s, daily_budget=None,
        ),
        "airplaneslive": SourceSpec(
            "airplaneslive", "airplanes.live", "https://api.airplanes.live/v2/point/{lat}/{lon}/{dist}",
            min_interval_s=1.5, daily_budget=None,
        ),
    }


@dataclass
class Budget:
    """Decides when a source may be called next."""

    spec: SourceSpec
    next_ok: float = 0.0            # epoch seconds
    failures: int = 0
    server_remaining: int | None = None
    requests: int = 0
    window_start: float = field(default_factory=time.time)

    @property
    def interval(self) -> float:
        """Seconds between requests so the daily budget lasts the whole day."""
        if self.spec.daily_budget:
            iv = 86400 / max(1, self.spec.daily_budget)
            # if the server says we have very little left, slow down further
            if self.server_remaining is not None and self.server_remaining < 20:
                iv = max(iv, 1800)
            return max(self.spec.min_interval_s, iv)
        return self.spec.min_interval_s

    def ready(self, now: float) -> bool:
        return now >= self.next_ok

    def record_ok(self, now: float, headers: httpx.Headers) -> None:
        self.failures = 0
        self.requests += 1
        rem = headers.get("x-ratelimit-remaining")
        if rem:
            try:
                self.server_remaining = int(str(rem).split(",")[0].strip())
            except ValueError:
                pass
        self.next_ok = now + self.interval

    def record_error(self, now: float, retry_after: float | None = None) -> float:
        self.failures += 1
        backoff = retry_after if retry_after is not None else min(1800.0, 15.0 * 2 ** (self.failures - 1))
        self.next_ok = now + max(backoff, self.interval)
        return backoff


def parse_v2(payload: dict[str, Any], source: str, s: Settings) -> pd.DataFrame:
    """Turn an ADS-B Exchange v2 JSON response into rows for `aircraft_positions`."""
    now_raw = float(payload.get("now") or time.time() * 1000)
    # adsb.lol sends milliseconds, adsb.fi sends seconds — normalise to ms
    now_ms = now_raw * 1000 if now_raw < 1e11 else now_raw
    rows: list[dict[str, Any]] = []
    for ac in payload.get("ac") or payload.get("aircraft") or []:
        lat, lon = ac.get("lat"), ac.get("lon")
        if lat is None or lon is None or not s.in_bbox(lat, lon):
            continue
        if int(ac.get("dbFlags") or 0) & (DB_FLAG_PIA | DB_FLAG_LADD):
            continue  # respect privacy flags
        seen_pos = float(ac.get("seen_pos") or 0.0)
        if seen_pos > 60:
            continue  # stale position
        alt = ac.get("alt_baro")
        ground = alt == "ground"
        rows.append({
            "ts": datetime.fromtimestamp(now_ms / 1000 - seen_pos, tz=timezone.utc).replace(tzinfo=None),
            "hex": str(ac.get("hex", "")).lower().lstrip("~"),
            "callsign": clean_callsign(ac.get("flight")),
            "aircraft_type": ac.get("t") or "",
            "lat": float(lat), "lon": float(lon),
            "alt_baro": 0 if ground else (int(alt) if isinstance(alt, (int, float)) else None),
            "alt_geom": int(ac["alt_geom"]) if isinstance(ac.get("alt_geom"), (int, float)) else None,
            "gs": ac.get("gs"), "track": ac.get("track"),
            "nic": ac.get("nic"), "nac_p": ac.get("nac_p"),
            "squawk": ac.get("squawk") or "",
            "src_type": ac.get("type") or "",
            "on_ground": ground,
            "source": source,
        })
    df = pd.DataFrame(rows)
    if not df.empty:
        df["h3_cell"] = h3_cells(df["lat"].to_numpy(), df["lon"].to_numpy(), s.h3_resolution)
    return df


OnPositions = Callable[[pd.DataFrame], Awaitable[None]]
OnStatus = Callable[[str, str, str, dict[str, Any]], None]  # (source_id, state, detail, extra)


class AdsbPoller:
    """Round-robins the configured poll points across the available sources."""

    def __init__(self, s: Settings, on_positions: OnPositions, on_status: OnStatus) -> None:
        self.s = s
        self.on_positions = on_positions
        self.on_status = on_status
        specs = source_specs(s)
        self.budgets = [Budget(specs[sid]) for sid in s.adsb_sources if sid in specs]
        self.points = list(s.adsb_poll_points)

    def _headers(self, spec: SourceSpec) -> dict[str, str]:
        h = {"User-Agent": USER_AGENT, "Accept": "application/json"}
        if spec.id == "adsblol" and self.s.adsblol_api_key:
            h["x-api-key"] = self.s.adsblol_api_key
        return h

    def _pick(self, now: float) -> Budget | None:
        for b in self.budgets:
            if b.ready(now):
                return b
        return None

    async def poll_once(self, client: httpx.AsyncClient, point: tuple[float, float, int, str]) -> pd.DataFrame | None:
        """Fetch one poll point from the first source that is allowed to be called."""
        now = time.time()
        b = self._pick(now)
        if b is None:
            return None
        lat, lon, dist, label = point
        url = b.spec.url.format(lat=lat, lon=lon, dist=min(int(dist), 250))
        try:
            r = await client.get(url, headers=self._headers(b.spec))
            if r.status_code == 429:
                ra = float(r.headers.get("retry-after", "600") or 600)
                b.record_error(time.time(), retry_after=ra)
                self.on_status(b.spec.id, "degraded", f"rate limited — waiting {ra / 60:.0f} min", self._extra(b))
                return None
            if r.status_code in (401, 403):
                b.record_error(time.time(), retry_after=6 * 3600)
                self.on_status(b.spec.id, "offline", f"access refused (HTTP {r.status_code})", self._extra(b))
                return None
            r.raise_for_status()
            b.record_ok(time.time(), r.headers)
            df = parse_v2(r.json(), b.spec.id, self.s)
            self.on_status(b.spec.id, "online", f"{label}: {len(df)} aircraft", self._extra(b))
            return df
        except (httpx.HTTPError, ValueError) as exc:
            backoff = b.record_error(time.time())
            log.warning("%s failed for %s: %s (retry in %.0fs)", b.spec.name, label, exc, backoff)
            self.on_status(b.spec.id, "offline" if b.failures >= 3 else "degraded",
                           f"{type(exc).__name__}: retrying in {backoff:.0f}s", self._extra(b))
            return None

    def _extra(self, b: Budget) -> dict[str, Any]:
        return {"requests": b.requests, "server_remaining": b.server_remaining,
                "interval_s": round(b.interval, 1)}

    async def run(self) -> None:
        for b in self.budgets:
            self.on_status(b.spec.id, "starting", f"polling every ≥{b.interval:.0f}s", self._extra(b))
        gap = max(0.5, self.s.adsb_poll_interval_s / max(1, len(self.points)))
        i = 0
        async with httpx.AsyncClient(timeout=self.s.http_timeout_s, follow_redirects=True) as client:
            while True:
                point = self.points[i % len(self.points)]
                df = await self.poll_once(client, point)
                if df is not None and not df.empty:
                    await self.on_positions(df)
                    i += 1
                elif df is not None:
                    i += 1
                else:
                    # no source available right now: wait until the earliest one is
                    soonest = min(b.next_ok for b in self.budgets) - time.time()
                    await asyncio.sleep(min(max(soonest, 1.0), 60.0))
                    continue
                await asyncio.sleep(gap)
