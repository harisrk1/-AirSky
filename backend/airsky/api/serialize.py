"""Convert database rows / incidents into the JSON shapes the frontend expects."""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from typing import Any

from airsky.incidents import TYPE_LABEL


def ms(v: Any) -> float | None:
    """datetime (naive UTC) or epoch seconds → epoch milliseconds."""
    if v is None:
        return None
    if isinstance(v, datetime):
        return (v.replace(tzinfo=timezone.utc) if v.tzinfo is None else v).timestamp() * 1000
    return float(v) * 1000


def clean(v: Any) -> Any:
    """Make numpy/pandas scalars and NaN JSON-safe."""
    if v is None:
        return None
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    if hasattr(v, "item"):
        try:
            v = v.item()
        except (ValueError, AttributeError):
            pass
        if isinstance(v, float) and math.isnan(v):
            return None
    return v


def incident_to_json(inc: dict[str, Any]) -> dict[str, Any]:
    """Accepts either an Incident.to_dict() or a DB row."""

    def load(key: str, default: Any) -> Any:
        if key in inc and not isinstance(inc[key], str):
            return inc[key]
        raw = inc.get(f"{key}_json")
        return json.loads(raw) if raw else default

    details = dict(load("details", {}))
    details.pop("cell_stats", None) if len(json.dumps(details.get("cell_stats", {}))) > 4000 else None
    return {
        "id": inc["id"],
        "type": inc["type"],
        "type_label": TYPE_LABEL.get(inc["type"], inc["type"]),
        "domain": inc["domain"],
        "status": inc["status"],
        "start": ms(inc["start_ts"]),
        "end": ms(inc["end_ts"]),
        "updated": ms(inc["updated_ts"]),
        "lat": clean(inc["lat"]),
        "lon": clean(inc["lon"]),
        "h3_cell": inc.get("h3_cell"),
        "confidence": clean(inc["confidence"]),
        "title": inc.get("title") or "",
        "summary": inc.get("summary") or "",
        "reasons": load("reasons", []),
        "entities": load("entities", []),
        "cells": load("cells", []),
        "related": load("related", []),
        "details": details,
        "synthetic": bool(inc.get("synthetic", False)),
    }
