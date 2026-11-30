"""
6.4 Cross-domain confirmation — AIRSKY's signature feature.

Aircraft (ADS-B) and ships (AIS) are completely independent sensors: different
receivers, different radios, different operators.  When an AIR interference
incident (jamming or aircraft spoofing) and a SEA spoofing incident happen in
the same place (same H3 cell or its neighbours) at the same time (± 30 min),
the interference is "confirmed by both domains" and gets a higher confidence
than either incident alone.
"""

from __future__ import annotations

from airsky.config import Settings
from airsky.geo import h3_neighbourhood, haversine_km
from airsky.incidents import Incident, IncidentManager, Observation


class CrossDomainCorrelator:
    def __init__(self, manager: IncidentManager, s: Settings) -> None:
        self.m = manager
        self.s = s
        self._last: dict[str, tuple[tuple[str, ...], float]] = {}

    def _existing_key(self, a: Incident, matches: list[Incident]) -> str | None:
        """Re-use an open cross-domain incident about the same event (shared ships or touching cells)."""
        sea_ids = {m.id for m in matches}
        near = h3_neighbourhood(set(a.cells) | {a.h3_cell}, 2)
        for c in self.m.open_of_type("cross_domain"):
            if sea_ids & set(c.related) or a.id in c.related or near & set(c.cells):
                return c.key
        return None

    def run(self, t: float) -> list[Observation]:
        s = self.s
        pad = s.cross_time_minutes * 60
        horizon = t - 6 * 3600
        air = self.m.recent_of_type("jamming", "spoof_air", since=horizon)
        sea = self.m.recent_of_type("spoof_sea", since=horizon)
        if not air or not sea:
            return []
        obs: list[Observation] = []
        for a in air:
            near_cells = h3_neighbourhood(set(a.cells) | {a.h3_cell}, s.cross_ring)
            matches: list[Incident] = [
                x for x in sea
                if x.h3_cell in near_cells and x.start_ts <= a.end_ts + pad and x.end_ts >= a.start_ts - pad
            ]
            if not matches:
                continue
            key = self._existing_key(a, matches) or f"cross_domain:{a.id}"
            related = tuple(sorted([a.id, *(m.id for m in matches)]))
            end = max([a.end_ts, *(m.end_ts for m in matches)])
            if self._last.get(key) == (related, end):
                continue  # nothing new
            self._last[key] = (related, end)
            ships = {e["id"] for m in matches for e in m.entities if e.get("kind") == "ship"}
            best_sea = max(m.confidence for m in matches)
            conf = min(0.99, 1 - (1 - a.confidence) * (1 - best_sea) + 0.02 * (len(ships) - 1))
            dist = min(haversine_km(a.lat, a.lon, m.lat, m.lon) for m in matches)
            start = max(a.start_ts, min(m.start_ts for m in matches) - pad)
            overlap_min = max(0.0, (min(a.end_ts, max(m.end_ts for m in matches))
                                    - max(a.start_ts, min(m.start_ts for m in matches))) / 60)
            air_label = "GPS jamming" if a.type == "jamming" else "aircraft GPS spoofing"
            obs.append(Observation(
                type="cross_domain", key=key, ts=end, start_ts=start, lat=a.lat, lon=a.lon, confidence=conf,
                reasons=[
                    f"Air: {air_label} ({a.confidence:.0%} confidence) — {a.title}",
                    (f"Sea: {len(ships)} ship{'s' if len(ships) != 1 else ''} with impossible / on-land positions "
                    f"within {dist:,.0f} km"),
                    f"Overlap in time: {overlap_min:,.0f} min (window ±{s.cross_time_minutes:g} min)",
                    "Two independent sensor systems (ADS-B and AIS) agree",
                ],
                entities=[e for e in a.entities if e.get("kind") == "aircraft"][:20]
                + [e for m in matches for e in m.entities if e.get("kind") == "ship"],
                details={
                    "air_incident": a.id, "air_type": a.type, "sea_incidents": [m.id for m in matches],
                    "air_degraded": int(a.details.get("top_degraded", 0)),
                    "air_total": int(a.details.get("top_total", 0)),
                    "aircraft": sum(1 for e in a.entities if e.get("kind") == "aircraft"),
                    "ships": len(ships), "distance_km": round(dist, 1),
                },
                cells=list(a.cells), related=list(related),
            ))
        return obs
