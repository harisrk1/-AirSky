"""Tests for the live ADS-B client: response parsing and rate-limit budgeting (no network)."""

from __future__ import annotations

import httpx

from airsky.config import Settings
from airsky.ingest.adsb_client import Budget, parse_v2, source_specs

SAMPLE = {
    "now": 1750161600000,  # adsb.lol style: milliseconds
    "ac": [
        {"hex": "896720", "flight": "FDB2LA  ", "t": "B38M", "alt_baro": 35000, "alt_geom": 36900, "gs": 502.7,
         "track": 68.9, "lat": 24.64, "lon": 61.49, "nic": 8, "nac_p": 9, "squawk": "6223", "type": "adsb_icao",
         "seen_pos": 8.0},
        {"hex": "abc123", "lat": 24.0, "lon": 60.0, "alt_baro": "ground", "seen_pos": 1, "type": "adsb_icao"},
        {"hex": "noposition"},                                       # no position → skipped
        {"hex": "far", "lat": 51.5, "lon": -0.1, "seen_pos": 1},      # outside the region → skipped
        {"hex": "ladd", "lat": 24.0, "lon": 60.0, "dbFlags": 8},      # privacy flag → skipped
        {"hex": "stale", "lat": 24.0, "lon": 60.0, "seen_pos": 600},  # stale → skipped
    ],
}


def test_parse_v2(settings: Settings) -> None:
    df = parse_v2(SAMPLE, "adsblol", settings)
    assert list(df["hex"]) == ["896720", "abc123"]
    first = df.iloc[0]
    assert first["callsign"] == "FDB2LA"
    assert first["nic"] == 8 and first["nac_p"] == 9
    # position time = now - seen_pos
    assert abs(first["ts"].timestamp() - (1750161600 - 8)) < 1e-3
    assert bool(df.iloc[1]["on_ground"]) and df.iloc[1]["alt_baro"] == 0
    assert df["h3_cell"].notna().all()


def test_parse_v2_seconds_timestamp(settings: Settings) -> None:
    payload = {**SAMPLE, "now": 1750161600.0}  # adsb.fi style: seconds
    df = parse_v2(payload, "adsbfi", settings)
    assert abs(df.iloc[0]["ts"].timestamp() - (1750161600 - 8)) < 1e-3


def test_budget_spreads_daily_quota(settings: Settings) -> None:
    b = Budget(source_specs(settings)["adsblol"])
    assert b.interval == 86400 / settings.adsblol_daily_budget  # ~192 s for 450/day
    b.record_ok(1000.0, httpx.Headers({"x-ratelimit-remaining": "5, 5;w=86400"}))
    assert b.server_remaining == 5
    assert b.interval >= 1800  # nearly out of quota → slow right down
    assert not b.ready(1001.0)


def test_budget_backoff_and_retry_after(settings: Settings) -> None:
    b = Budget(source_specs(settings)["adsbfi"])
    assert b.interval == settings.adsbfi_min_interval_s
    first = b.record_error(0.0)
    second = b.record_error(0.0)
    assert second == 2 * first  # exponential back-off
    b.record_error(0.0, retry_after=600)
    assert b.next_ok >= 600 and not b.ready(599)
