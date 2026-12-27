"""
Incidents: the things AIRSKY tells people about.

Detectors produce `Observation`s ("at 14:32, aircraft 896720 jumped 180 nm").
The `IncidentManager` merges repeated observations of the same thing (same
`key`) into one `Incident` with a start, an end, a confidence score, a list of
reasons and a plain-language summary, stores it in DuckDB and notifies
listeners (the WebSocket feed).
"""

from __future__ import annotations

import hashlib
import logging
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime, timedelta, timezone
from typing import Any, Literal

import h3

from airsky import places
from airsky.config import Settings
from airsky.store.db import Database

log = logging.getLogger("airsky.incidents")

IncidentType = Literal["jamming", "spoof_air", "spoof_sea", "cross_domain", "dark_ship", "rendezvous", "emergency"]
Domain = Literal["air", "sea", "both"]

DOMAIN_OF: dict[str, Domain] = {
    "jamming": "air", "spoof_air": "air", "emergency": "air",
    "spoof_sea": "sea", "dark_ship": "sea", "rendezvous": "sea",
    "cross_domain": "both",
}

# An open incident is closed when it has not been observed for this long (seconds).
# Jamming is closed by its own tracker (after N quiet windows).
CLOSE_AFTER_S: dict[str, float] = {
    "spoof_air": 30 * 60,
    "spoof_sea": 30 * 60,
    "cross_domain": 45 * 60,
    "dark_ship": 24 * 3600,
    "rendezvous": 20 * 60,
    "emergency": 10 * 60,
    "jamming": 6 * 3600,  # safety net only
}

TYPE_LABEL: dict[str, str] = {
    "jamming": "GPS interference",
    "spoof_air": "Aircraft GPS spoofing",
    "spoof_sea": "Ship position spoofing",
    "cross_domain": "Confirmed by air & sea",
    "dark_ship": "Dark ship",
    "rendezvous": "At-sea rendezvous",
    "emergency": "Emergency over water",
}


@dataclass
class Observation:
    """One detector finding at one moment."""

    type: IncidentType
    key: str                       # same key => same incident (e.g. "spoof_air:896720")
    ts: float                      # epoch seconds of this observation
    lat: float
    lon: float
    confidence: float
    reasons: list[str]
    entities: list[dict[str, Any]] = field(default_factory=list)
    details: dict[str, Any] = field(default_factory=dict)
    start_ts: float | None = None  # when it really started, if known (e.g. last AIS report of a dark ship)
    cells: list[str] = field(default_factory=list)
    related: list[str] = field(default_factory=list)
    close: bool = False            # detector says it is over (e.g. dark ship reappeared)


@dataclass
class Incident:
    id: str
    type: IncidentType
    domain: Domain
    status: Literal["open", "closed"]
    start_ts: float
    end_ts: float
    updated_ts: float
    lat: float
    lon: float
    h3_cell: str
    confidence: float
    reasons: list[str]
    entities: list[dict[str, Any]]
    cells: list[str]
    related: list[str]
    details: dict[str, Any]
    key: str
    synthetic: bool = False
    title: str = ""
    summary: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


# --------------------------------------------------------------------------- #
# Formatting helpers (Pakistan Standard Time in the text, UTC in the database)
# --------------------------------------------------------------------------- #
def _local(ts: float, s: Settings) -> datetime:
    return datetime.fromtimestamp(ts, tz=timezone(timedelta(hours=s.display_tz_offset_hours)))


def fmt_time(ts: float, s: Settings, with_date: bool = False) -> str:
    d = _local(ts, s)
    return d.strftime("%d %b %H:%M") if with_date else d.strftime("%H:%M")


def fmt_span(start: float, end: float, s: Settings, is_open: bool) -> str:
    same_day = _local(start, s).date() == _local(end, s).date()
    a = fmt_time(start, s, with_date=True)
    if is_open:
        return f"since {a} {s.display_tz_name}"
    b = fmt_time(end, s, with_date=not same_day)
    return f"from {a} to {b} {s.display_tz_name}"


def fmt_duration(seconds: float) -> str:
    m = round(seconds / 60)
    if m < 60:
        return f"{m} min"
    h, m = divmod(m, 60)
    return f"{h} h {m:02d} min" if m else f"{h} h"


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


# --------------------------------------------------------------------------- #
# Plain-language summaries
# --------------------------------------------------------------------------- #
def summarize(inc: Incident, s: Settings) -> tuple[str, str]:
    """(title, summary) for an incident — template based, no AI involved."""
    d = inc.details
    where = places.describe(inc.lat, inc.lon)
    area = places.short_area(inc.lat, inc.lon)
    span = fmt_span(inc.start_ts, inc.end_ts, s, inc.status == "open")
    sim = " (simulated data)" if inc.synthetic else ""

    if inc.type == "jamming":
        n, deg = int(d.get("top_total", 0)), int(d.get("top_degraded", 0))
        cells = int(d.get("max_cells", len(inc.cells)))
        title = f"GPS interference — {area}"
        text = (f"GPS interference {where} {span}. At its peak, {deg} of {n} aircraft "
                f"({100 * deg / max(n, 1):.0f}%) reported degraded GPS across {_plural(cells, 'map cell')}.")
        if inc.end_ts - inc.start_ts >= 3600:
            text += f" It lasted {fmt_duration(inc.end_ts - inc.start_ts)}."
        return title, text + sim

    if inc.type == "spoof_air":
        n_air = sum(1 for e in inc.entities if e.get("kind") == "aircraft")
        ent = next((e for e in inc.entities if e.get("kind") == "aircraft"), {})
        cs = d.get("callsign") or ent.get("label") or d.get("hex") or "unknown aircraft"
        if n_air > 1:
            cs = f"{n_air} aircraft"
            title = f"Aircraft GPS spoofing — {n_air} aircraft at one false spot"
        elif d.get("max_jump_nm"):
            title = f"Aircraft position jump — {cs}"
        else:
            title = f"Aircraft GPS altitude anomaly — {cs}"
        parts = []
        if d.get("max_jump_nm"):
            parts.append(f"its reported position jumped {d['max_jump_nm']:,.0f} nm "
                         f"(implied {d.get('max_speed_kt', 0):,.0f} kt)")
        if d.get("max_alt_diff_ft"):
            parts.append(f"its GPS altitude shifted {d['max_alt_diff_ft']:,.0f} ft from its normal offset to "
                         "barometric altitude while GPS integrity was low")
        if d.get("cluster_size", 0) >= s.air_spoof_cluster_min_aircraft:
            parts.append(f"{d['cluster_size']} aircraft jumped to the same false location")
        text = (f"{cs} {where} {span}: " + "; ".join(parts) + ". This is a typical sign of GPS spoofing."
                if n_air <= 1 else
                f"{n_air} aircraft {where} {span} suddenly reported positions at the same false location "
                f"(jumps of up to {d.get('max_jump_nm', 0):,.0f} nm) with GPS integrity near zero — a strong "
                f"sign of GPS spoofing.")
        return title, text + sim

    if inc.type == "spoof_sea":
        n_ships = sum(1 for e in inc.entities if e.get("kind") == "ship")
        if n_ships > 1:
            title = f"Ship position spoofing — {n_ships} ships at one false spot"
            text = (f"{n_ships} ships {where} {span} reported positions at the same false location"
                    + (f", {d.get('inland_km', 0):,.0f} km inland" if d.get("on_land") else "")
                    + f" (jumps of up to {d.get('max_jump_nm', 0):,.0f} nm). Their real positions were at sea — a "
                    "classic GPS-spoofing pattern.")
            return title, text + sim
        ent = next((e for e in inc.entities if e.get("kind") == "ship"), {})
        name = d.get("name") or ent.get("label") or f"MMSI {d.get('mmsi') or ent.get('id')}"
        title = f"Ship position spoofing — {name}"
        parts = []
        if d.get("max_jump_nm"):
            parts.append(f"its AIS position jumped {d['max_jump_nm']:,.0f} nm (implied {d.get('max_speed_kt', 0):,.0f} kn)")
        if d.get("on_land"):
            parts.append(f"it was reported {d.get('inland_km', 0):,.0f} km inland")
        if d.get("cluster_size", 0) >= s.sea_spoof_cluster_min_ships:
            parts.append(f"{d['cluster_size']} ships reported the same position")
        text = f"{name} {where} {span}: " + "; ".join(parts) + "."
        return title, text + sim

    if inc.type == "cross_domain":
        n_air = int(d.get("air_degraded", 0))
        n_air_total = int(d.get("air_total", 0))
        n_ships = int(d.get("ships", 0))
        title = f"Confirmed by air & sea — {area}"
        air_txt = (f"{n_air} of {n_air_total} aircraft reported degraded GPS" if n_air_total
                   else f"{_plural(int(d.get('aircraft', 0)), 'aircraft')} showed GPS spoofing")
        text = (f"GPS interference {where} {span}. {air_txt}. {_plural(n_ships, 'ship')} nearby showed "
                f"position jumps at the same time — confirmed by both air and sea.")
        return title, text + sim

    if inc.type == "dark_ship":
        name = d.get("name") or f"MMSI {d.get('mmsi')}"
        title = f"Dark ship — {name}"
        silent = fmt_duration(float(d.get("silent_s", inc.end_ts - inc.start_ts)))
        text = (f"{name} stopped broadcasting AIS {where} at {fmt_time(inc.start_ts, s, True)} "
                f"{s.display_tz_name} and stayed silent for {silent}, while "
                f"{_plural(int(d.get('nearby_ships', 0)), 'other ship')} in the same area kept being received.")
        if d.get("reappeared"):
            text += (f" It reappeared {d.get('reappear_km', 0):,.0f} km away at "
                     f"{fmt_time(float(d['reappeared_ts']), s, True)} {s.display_tz_name}.")
        return title, text + sim

    if inc.type == "rendezvous":
        a, b = d.get("name_a") or d.get("mmsi_a"), d.get("name_b") or d.get("mmsi_b")
        title = f"At-sea rendezvous — {a} & {b}"
        text = (f"{a} and {b} stayed within {d.get('max_distance_m', 0):,.0f} m of each other at under "
                f"{s.rdv_max_speed_kt:g} kn {where} {span} ({fmt_duration(inc.end_ts - inc.start_ts)}), "
                f"{d.get('offshore_nm', 0):,.0f} nm from the nearest coast and outside known anchorages.")
        return title, text + sim

    if inc.type == "emergency":
        cs = d.get("callsign") or d.get("hex")
        code = d.get("squawk", "7700")
        meaning = {"7700": "general emergency", "7600": "radio failure"}.get(code, "emergency")
        title = f"Squawk {code} over water — {cs}"
        ships = d.get("nearest_ships", [])
        text = f"{cs} squawked {code} ({meaning}) {where} {span}."
        if ships:
            first = ships[0]
            text += (f" {_plural(len(ships), 'ship')} within reach; nearest: {first['name']} "
                     f"{first['distance_km']:,.0f} km {first['compass']}.")
        else:
            text += " No ships are currently being received nearby (possible AIS coverage gap)."
        return title, text + sim

    return TYPE_LABEL.get(inc.type, inc.type), where


# --------------------------------------------------------------------------- #
# Manager
# --------------------------------------------------------------------------- #
Listener = Callable[[Incident, str], None]


def incident_id(obs: Observation) -> str:
    """A stable id: the same evidence always gets the same id, so shared links
    to an incident keep working when the demo data is rebuilt."""
    digest = hashlib.sha1(f"{obs.type}|{obs.key}|{obs.start_ts or obs.ts:.0f}".encode()).hexdigest()
    return f"{obs.type}-{digest[:10]}"


class IncidentManager:
    """Merges observations into incidents, persists them and notifies listeners."""

    def __init__(self, db: Database, settings: Settings, synthetic: bool = False) -> None:
        self.db = db
        self.s = settings
        self.synthetic = synthetic
        self.open: dict[str, Incident] = {}          # key -> open incident
        self.recent: dict[str, Incident] = {}        # id -> incident (open + recently closed)
        self.listeners: list[Listener] = []
        self._load_open()

    # ---------------------------------------------------------------- setup --
    def _load_open(self) -> None:
        """Re-load open incidents after a restart so they keep being updated."""
        import json

        for r in self.db.rows("SELECT * FROM incidents WHERE status = 'open'"):
            inc = Incident(
                id=r["id"], type=r["type"], domain=r["domain"], status="open",
                start_ts=r["start_ts"].replace(tzinfo=UTC).timestamp(),
                end_ts=r["end_ts"].replace(tzinfo=UTC).timestamp(),
                updated_ts=r["updated_ts"].replace(tzinfo=UTC).timestamp(),
                lat=r["lat"], lon=r["lon"], h3_cell=r["h3_cell"], confidence=r["confidence"],
                reasons=json.loads(r["reasons_json"] or "[]"), entities=json.loads(r["entities_json"] or "[]"),
                cells=json.loads(r["cells_json"] or "[]"), related=json.loads(r["related_json"] or "[]"),
                details=json.loads(r["details_json"] or "{}"), key=r["key"], synthetic=bool(r["synthetic"]),
                title=r["title"] or "", summary=r["summary"] or "",
            )
            self.open[inc.key] = inc
            self.recent[inc.id] = inc

    def subscribe(self, fn: Listener) -> None:
        self.listeners.append(fn)

    # ----------------------------------------------------------- observing --
    def observe(self, obs: Observation, now: float) -> Incident:
        inc = self.open.get(obs.key)
        if inc is not None and obs.ts - inc.end_ts > CLOSE_AFTER_S.get(obs.type, 3600):
            self._close(inc, now)
            inc = None
        if inc is None:
            inc = self._create(obs, now)
            event = "new"
        else:
            self._merge(inc, obs, now)
            event = "update"
        if obs.close:
            self._close(inc, now, notify=False)
            event = "closed" if event == "update" else event
        self._finish(inc, event)
        return inc

    def _create(self, obs: Observation, now: float) -> Incident:
        cell = h3.latlng_to_cell(obs.lat, obs.lon, self.s.h3_resolution)
        inc = Incident(
            id=incident_id(obs),
            type=obs.type, domain=DOMAIN_OF[obs.type], status="open",
            start_ts=min(obs.start_ts or obs.ts, obs.ts), end_ts=obs.ts, updated_ts=now,
            lat=obs.lat, lon=obs.lon, h3_cell=cell, confidence=round(obs.confidence, 3),
            reasons=list(obs.reasons), entities=list(obs.entities),
            cells=sorted(set(obs.cells) | {cell}), related=list(obs.related), details=dict(obs.details),
            key=obs.key, synthetic=self.synthetic,
        )
        self.open[obs.key] = inc
        self.recent[inc.id] = inc
        return inc

    def _merge(self, inc: Incident, obs: Observation, now: float) -> None:
        inc.end_ts = max(inc.end_ts, obs.ts)
        if obs.start_ts is not None:
            inc.start_ts = min(inc.start_ts, obs.start_ts)
        inc.updated_ts = now
        inc.confidence = round(max(inc.confidence, obs.confidence), 3)
        # Moving phenomena follow the latest observation; one-off events keep their first location.
        if inc.type in ("jamming", "rendezvous", "emergency", "cross_domain"):
            inc.lat, inc.lon = obs.lat, obs.lon
            inc.h3_cell = h3.latlng_to_cell(obs.lat, obs.lon, self.s.h3_resolution)
        # newest wording wins for each kind of reason ("Position jumped …", "Overlap in time …")
        def kind(r: str) -> str:
            # "13 adjacent map cells at …" and "7 adjacent map cells at …" are the same kind of reason
            # the first two words without digits name the kind of reason ("Nearest ship:", "Overlap in" …)
            return " ".join([w for w in r.split() if not any(ch.isdigit() for ch in w)][:2])
        merged = {kind(r): r for r in inc.reasons}
        merged.update({kind(r): r for r in obs.reasons})
        inc.reasons = list(merged.values())[-8:]
        by_id = {(e.get("kind"), str(e.get("id"))): e for e in inc.entities}
        for e in obs.entities:
            by_id[(e.get("kind"), str(e.get("id")))] = {**by_id.get((e.get("kind"), str(e.get("id"))), {}), **e}
        inc.entities = list(by_id.values())[:60]
        inc.cells = sorted(set(inc.cells) | set(obs.cells))
        inc.related = sorted(set(inc.related) | set(obs.related))
        for k, v in obs.details.items():
            old = inc.details.get(k)
            if k.startswith(("max_", "peak_")) and isinstance(v, (int, float)) and isinstance(old, (int, float)):
                inc.details[k] = max(old, v)
            elif k == "windows" and isinstance(old, int):
                inc.details[k] = old + 1
            else:
                inc.details[k] = v

    def _close(self, inc: Incident, now: float, notify: bool = True) -> None:
        inc.status = "closed"
        inc.updated_ts = now
        self.open.pop(inc.key, None)
        if notify:
            self._finish(inc, "closed")

    def _finish(self, inc: Incident, event: str) -> None:
        inc.title, inc.summary = summarize(inc, self.s)
        try:
            self.db.upsert_incident(inc.to_dict())
        except Exception:  # never let storage problems kill detection
            log.exception("could not store incident %s", inc.id)
        for fn in self.listeners:
            try:
                fn(inc, event)
            except Exception:
                log.exception("incident listener failed")

    def reopen(self, inc: Incident) -> None:
        """Re-open a recently closed incident (e.g. jamming that paused for a few windows)."""
        inc.status = "open"
        self.open[inc.key] = inc
        self.recent[inc.id] = inc

    # -------------------------------------------------------------- upkeep --
    def close_key(self, key: str, now: float) -> None:
        inc = self.open.get(key)
        if inc:
            self._close(inc, now)

    def sweep(self, now: float) -> None:
        """Close incidents that have not been observed for a while; forget old closed ones."""
        for inc in list(self.open.values()):
            if inc.type == "jamming":
                continue
            if now - inc.end_ts > CLOSE_AFTER_S.get(inc.type, 3600):
                self._close(inc, now)
        horizon = now - 48 * 3600
        for iid, inc in list(self.recent.items()):
            if inc.status == "closed" and inc.end_ts < horizon:
                del self.recent[iid]

    def open_of_type(self, *types: str) -> list[Incident]:
        return [i for i in self.open.values() if i.type in types]

    def recent_of_type(self, *types: str, since: float) -> list[Incident]:
        return [i for i in self.recent.values() if i.type in types and i.end_ts >= since]


def now_s() -> float:
    return time.time()
