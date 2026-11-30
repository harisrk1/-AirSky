"""6.2 / 6.3 Spoofing detectors (aircraft and ships). Filled in during Phase 3."""

from __future__ import annotations

from typing import Any

from airsky.config import Settings


def flag_ship_track(rows: list[dict[str, Any]], s: Settings) -> list[str | None]:
    return [None for _ in rows]
