"""
Rounds for "Spot the spoof", the AIRSKY game (frontend/play), built from a real day.

Two kinds of round, both taken from what AIRSKY's own detectors found that day:

  * spoof — four aircraft fly for 14 minutes; one of them reports a position no aircraft
            could reach (a spoofing incident). The other three are real neighbours that are
            not spoofed: where possible one that drops out of receiver coverage for a while
            and one that makes a sharp turn, so the player learns what is *not* spoofing.
  * zone  — every aircraft in a wide area at one moment, white or amber by the GPS quality it
            reports; the player taps where GPS is failing. The answer is the centre of the
            interference cells of a jamming incident at its worst moment.

The output is small (tens of kB) and is written as <dataset>/game.json by export_demo.py.
`daily` lists the five rounds everyone plays for that day, easiest first.
"""

from __future__ import annotations

import random
from typing import Any

import h3

from airsky.engine import Engine
from airsky.geo import bearing_deg, haversine_km
from airsky.store.db import to_utc_naive

WINDOW_BEFORE_S = 9 * 60     # normal flight shown before the jump
WINDOW_AFTER_S = 5 * 60
DECOY_BOX_DEG = 3.0          # neighbours are looked for this far around the spoofed aircraft
MIN_POINTS = 12
SPREAD_KM = 30               # decoys are at least this far from each other and from the answer
ZONE_SHIFT_DEG = 3.0         # the zone round's view is off-centre by up to this, so the middle is no clue
ZONE_BOX_DEG = 7.5           # a zone round shows aircraft this far around the answer
MAX_SPOOF_ROUNDS = 8
MAX_ZONE_ROUNDS = 4


def _rows(e: Engine, sql: str, **params: Any) -> list[dict[str, Any]]:
    return e.db.rows(sql, params)


def _epoch(ts: Any) -> float:
    return float(ts.timestamp()) if hasattr(ts, "timestamp") else float(ts)


def _impossible(e: Engine, p: list[dict[str, Any]]) -> list[int]:
    """Indexes k where the step from p[k] to p[k+1] is physically impossible (the detector's rule)."""
    s = e.s
    out = []
    for k in range(len(p) - 1):
        dt = max(1.0, p[k + 1]["t"] - p[k]["t"])
        nm = haversine_km(p[k]["lat"], p[k]["lon"], p[k + 1]["lat"], p[k + 1]["lon"]) / 1.852
        if nm > s.air_spoof_min_jump_nm and nm / (dt / 3600) > s.air_spoof_max_speed_kt:
            out.append(k)
    return out


def _degraded(e: Engine, r: dict[str, Any]) -> int:
    s = e.s
    nic, nacp = r.get("nic"), r.get("nac_p")
    return int((nic is not None and nic < s.jam_nic_threshold) or (nacp is not None and nacp < s.jam_nacp_threshold))


def _positions(e: Engine, a: float, b: float, lat: float, lon: float, box: float,
               hexes: list[str] | None = None) -> dict[str, list[dict[str, Any]]]:
    """Airborne positions between two times (s), for some aircraft or near a point, grouped by aircraft."""
    params: dict[str, Any] = {"a": to_utc_naive(a), "b": to_utc_naive(b)}
    if hexes:
        where = "list_contains($hexes, hex)"
        params["hexes"] = hexes
    else:
        where = "lat BETWEEN $la0 AND $la1 AND lon BETWEEN $lo0 AND $lo1"
        params |= {"la0": lat - box, "la1": lat + box, "lo0": lon - box, "lo1": lon + box}
    rows = e.db.rows(
        f"""
        SELECT hex, ts, lat, lon, alt_baro, nic, nac_p, callsign, aircraft_type
        FROM aircraft_positions
        WHERE ts >= $a AND ts <= $b AND NOT coalesce(on_ground, false) AND {where}
        ORDER BY hex, ts
        """,
        params,
    )
    by: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        r["t"] = _epoch(r["ts"])
        by.setdefault(r["hex"], []).append(r)
    return by


def _turn_deg(p: list[dict[str, Any]]) -> float:
    """Largest change of heading within about four minutes, in degrees, from 2-minute chords
    (single reports wobble too much to read a heading from)."""
    hd: list[tuple[float, float]] = []
    j = 0
    for i in range(len(p)):
        while j < len(p) and p[j]["t"] - p[i]["t"] < 120:
            j += 1
        if j >= len(p):
            break
        if haversine_km(p[i]["lat"], p[i]["lon"], p[j]["lat"], p[j]["lon"]) > 5:
            hd.append((p[i]["t"], bearing_deg(p[i]["lat"], p[i]["lon"], p[j]["lat"], p[j]["lon"])))
    best = 0.0
    for a in range(len(hd)):
        for b in range(a + 1, len(hd)):
            if hd[b][0] - hd[a][0] > 240:
                break
            best = max(best, abs((hd[b][1] - hd[a][1] + 540) % 360 - 180))
    return best


def _gap_min(p: list[dict[str, Any]]) -> float:
    return max((p[k + 1]["t"] - p[k]["t"] for k in range(len(p) - 1)), default=0.0) / 60


def _track(p: list[dict[str, Any]], t0: float, e: Engine) -> list[list[float]]:
    # [seconds after the round's start, lat, lon, flight level, degraded]
    return [[round(r["t"] - t0), round(r["lat"], 4), round(r["lon"], 4),
             max(0, round((r["alt_baro"] or 0) / 100)), _degraded(e, r)] for r in p]


def _label(p: list[dict[str, Any]], hx: str) -> tuple[str, str]:
    cs = next((str(r["callsign"]).strip() for r in reversed(p) if r.get("callsign") and str(r["callsign"]).strip()), "")
    ty = next((str(r["aircraft_type"]) for r in reversed(p) if r.get("aircraft_type")), "")
    return cs or hx.upper(), ty


def _pick_decoys(cands: list[dict[str, Any]], answer: list[tuple[float, float]], strict: bool) -> list[dict[str, Any]]:
    """Three decoys whose paths the eye can tell apart: each at least SPREAD_KM from the others, and from the
    answer, at the moment of the jump and (when strict) where the round ends too, so four arrivals at one
    airport don't end the round as one blob. One with a gap in coverage and one that turns hard, if any."""
    taken = [answer]

    def at(c: dict[str, Any]) -> list[tuple[float, float]]:
        return c["at"] if strict else c["at"][:1]

    def apart(c: dict[str, Any]) -> bool:
        return all(haversine_km(x[0], x[1], y[0], y[1]) >= SPREAD_KM for q in taken for x, y in zip(at(c), q, strict=True))

    pick: list[dict[str, Any]] = []

    def take(c: dict[str, Any], note: str) -> None:
        pick.append({**c, "note": note})
        taken.append(at(c))

    gap = [c for c in cands[:60] if c["gap"] >= 4 and apart(c)]
    if gap:
        take(max(gap, key=lambda c: c["gap"]), "gap")
    turn = [c for c in cands[:60] if c["turn"] >= 50 and c["gap"] < 4 and apart(c)]
    if turn:
        take(max(turn, key=lambda c: c["turn"]), "turn")
    for c in cands:
        if len(pick) == 3:
            break
        if all(c["hex"] != q["hex"] for q in pick) and apart(c):
            take(c, "normal")
    return pick if len(pick) == 3 else []


def spoof_round(e: Engine, inc: dict[str, Any], spoofed: set[str], rng: random.Random) -> dict[str, Any] | None:
    d = inc.get("details") or {}
    ents = inc.get("entities") or []
    if not d.get("max_jump_nm") or not ents:
        return None
    hx = str(ents[0]["id"])
    start = inc["start"] / 1000
    mine = _positions(e, start - 1800, start + 1800, 0, 0, 0, [hx]).get(hx, [])
    jumps = _impossible(e, mine)
    if not jumps:
        return None
    # the biggest leap, nearest the incident's start
    k = max(jumps, key=lambda j: (haversine_km(mine[j]["lat"], mine[j]["lon"], mine[j + 1]["lat"], mine[j + 1]["lon"]),
                                  -abs(mine[j]["t"] - start)))
    tj = mine[k + 1]["t"]
    a, b = tj - WINDOW_BEFORE_S, tj + WINDOW_AFTER_S
    win = [r for r in mine if a <= r["t"] <= b]
    if sum(1 for r in win if r["t"] < tj) < 8:
        return None
    fr = mine[k]

    # Neighbours: airborne the whole window, never jumping, not part of any spoofing incident
    cands: list[dict[str, Any]] = []
    for h, p in _positions(e, a, b, fr["lat"], fr["lon"], DECOY_BOX_DEG).items():
        if h in spoofed or h == hx or len(p) < MIN_POINTS or _impossible(e, p):
            continue
        if p[0]["t"] > a + 120 or p[-1]["t"] < b - 120:
            continue
        near = min(p, key=lambda r: abs(r["t"] - tj))
        cands.append({"hex": h, "p": p, "gap": _gap_min(p), "turn": _turn_deg(p),
                      "at": [(near["lat"], near["lon"]), (p[-1]["lat"], p[-1]["lon"])],
                      "km": haversine_km(near["lat"], near["lon"], fr["lat"], fr["lon"])})
    cands.sort(key=lambda c: (c["km"], c["hex"]))
    pick = _pick_decoys(cands, [(fr["lat"], fr["lon"]), (win[-1]["lat"], win[-1]["lon"])], strict=True)
    loose = not pick
    if loose:
        pick = _pick_decoys(cands, [(fr["lat"], fr["lon"])], strict=False)
    if not pick:
        return None

    cs, ty = _label(mine, hx)
    nm = haversine_km(fr["lat"], fr["lon"], mine[k + 1]["lat"], mine[k + 1]["lon"]) / 1.852
    dt = max(1.0, mine[k + 1]["t"] - fr["t"])
    tracks: list[dict[str, Any]] = [{"id": hx, "cs": cs, "type": ty, "note": "spoof", "p": _track(win, a, e)}]
    for c in pick:
        c_cs, c_ty = _label(c["p"], c["hex"])
        tracks.append({"id": c["hex"], "cs": c_cs, "type": c_ty, "note": c["note"], "p": _track(c["p"], a, e),
                       "gap": round(c["gap"], 1), "turn": round(c["turn"])})
    rng.shuffle(tracks)
    return {
        "kind": "spoof", "id": inc["id"], "t0": round(a * 1000), "dur": round(b - a), "_loose": loose,
        "answer": next(i for i, t in enumerate(tracks) if t["note"] == "spoof"), "tracks": tracks,
        "jump": {"at": round(tj - a), "from": [round(fr["lat"], 4), round(fr["lon"], 4)],
                 "to": [round(mine[k + 1]["lat"], 4), round(mine[k + 1]["lon"], 4)],
                 "nm": round(nm, 1), "s": round(dt), "kt": round(nm / (dt / 3600))},
        "title": inc["title"],
    }


def zone_round(e: Engine, inc: dict[str, Any], jam: dict[int, list[Any]], rng: random.Random) -> dict[str, Any] | None:
    cells = set(inc.get("cells") or [])
    if not cells:
        return None
    # its worst moment: the 5-minute frame with the most degraded aircraft in its cells
    best_t: int | None = None
    best_n = 0.0
    for t, rows in jam.items():
        if not (inc["start"] - 300_000 <= t <= inc["end"] + 300_000):
            continue
        n = sum(r[2] for r in rows if r[0] in cells and r[4] in (1, 2, 3))
        if n > best_n:
            best_t, best_n = t, n
    if best_t is None or best_n < 4:
        return None
    hot = [r for r in jam[best_t] if r[4] in (1, 2, 3)]
    mine = [r for r in hot if r[0] in cells]
    w = sum(r[2] for r in mine)
    # weighted centre on the sphere (cells are small, so averaging lat/lon is fine here)
    clat = sum(h3.cell_to_latlng(r[0])[0] * r[2] for r in mine) / w
    clon = sum(h3.cell_to_latlng(r[0])[1] * r[2] for r in mine) / w

    at = best_t / 1000
    s = e.s
    # the field of aircraft is centred near the answer, never on it
    vlat = clat + rng.uniform(-ZONE_SHIFT_DEG, ZONE_SHIFT_DEG)
    vlon = clon + rng.uniform(-ZONE_SHIFT_DEG, ZONE_SHIFT_DEG) * 1.3
    rows = _rows(
        e,
        """
        SELECT hex, lat, lon, nic, nac_p FROM aircraft_positions
        WHERE ts > $a AND ts <= $b AND NOT coalesce(on_ground, false)
          AND lat BETWEEN $la0 AND $la1 AND lon BETWEEN $lo0 AND $lo1
        QUALIFY row_number() OVER (PARTITION BY hex ORDER BY ts DESC) = 1
        """,
        a=to_utc_naive(at - 300), b=to_utc_naive(at),
        la0=max(s.bbox_lat_min, vlat - ZONE_BOX_DEG), la1=min(s.bbox_lat_max, vlat + ZONE_BOX_DEG),
        lo0=max(s.bbox_lon_min, vlon - ZONE_BOX_DEG * 1.3), lo1=min(s.bbox_lon_max, vlon + ZONE_BOX_DEG * 1.3),
    )
    ac = sorted([[round(r["lat"], 3), round(r["lon"], 3), _degraded(e, r)] for r in rows])
    if len(ac) < 30 or sum(a[2] for a in ac) < 4:
        return None
    shown = [r for r in hot if abs(h3.cell_to_latlng(r[0])[0] - vlat) < ZONE_BOX_DEG + 1
             and abs(h3.cell_to_latlng(r[0])[1] - vlon) < ZONE_BOX_DEG * 1.3 + 1]
    out_cells = []
    for r in shown:
        lat, lon = h3.cell_to_latlng(r[0])
        vlat, vlon = h3.cell_to_boundary(r[0])[0]
        out_cells.append([round(lat, 3), round(lon, 3), r[4], round(bearing_deg(lat, lon, vlat, vlon), 1),
                          round(haversine_km(lat, lon, vlat, vlon), 1), int(r[0] in cells)])
    return {
        "kind": "zone", "id": inc["id"], "t": best_t, "area": inc["title"].split(" — ")[-1],
        "centre": [round(clat, 3), round(clon, 3)], "aircraft": ac, "cells": out_cells,
        "degraded": best_n, "min": round((inc["end"] - inc["start"]) / 60_000), "title": inc["title"],
    }


def build(e: Engine, incidents: list[dict[str, Any]], jam: dict[int, list[Any]], day: str, label: str) -> dict[str, Any]:
    rng = random.Random(f"airsky-play-{day}")
    spoofed = {str(x["id"]) for i in incidents if i["type"] == "spoof_air" for x in (i.get("entities") or [])}

    spoof: list[dict[str, Any]] = []
    seen: set[str] = set()
    jumps = [i for i in incidents if i["type"] == "spoof_air" and (i.get("details") or {}).get("max_jump_nm")]
    for inc in sorted(jumps, key=lambda i: (-(i["details"]["max_jump_nm"]), i["id"])):
        hx = str((inc.get("entities") or [{}])[0].get("id"))
        if hx in seen:
            continue
        r = spoof_round(e, inc, spoofed, rng)
        if r:
            seen.add(hx)
            spoof.append(r)
        if len(spoof) >= MAX_SPOOF_ROUNDS:
            break
    # big leaps are easy, small ones are hard: keep a spread, then order easy → hard
    spoof.sort(key=lambda r: -r["jump"]["nm"])

    zone: list[dict[str, Any]] = []
    jams = sorted((i for i in incidents if i["type"] == "jamming"), key=lambda i: -(i["end"] - i["start"]))
    for inc in jams:
        r = zone_round(e, inc, jam, rng)
        if not r:
            continue
        # different places, so two zone rounds never have the same answer
        if all(haversine_km(r["centre"][0], r["centre"][1], z["centre"][0], z["centre"][1]) > 250 for z in zone):
            zone.append(r)
        if len(zone) >= MAX_ZONE_ROUNDS:
            break

    # two zone rounds over different seas or countries make a better day than two in one gulf
    firsts: list[dict[str, Any]] = []
    for z in zone:
        if all(z["title"] != f["title"] for f in firsts):
            firsts.append(z)
    zone = firsts + [z for z in zone if z not in firsts]

    rounds = spoof + zone
    daily: list[int] = []
    if spoof:
        # the daily five use rounds whose paths stay apart to the end, when there are enough of them
        tidy = [i for i, r in enumerate(spoof) if not r["_loose"]]
        if len(tidy) < 3:
            tidy = list(range(len(spoof)))
        n = len(tidy)
        s_idx = sorted({tidy[0], tidy[n // 2], tidy[-1]}) if n >= 3 else tidy
        z_idx = [len(spoof) + i for i in range(min(2, len(zone)))]
        # spoof (easy), zone, spoof (medium), zone, spoof (hard)
        order = [s_idx[0]] + z_idx[:1] + s_idx[1:2] + z_idx[1:2] + s_idx[2:]
        # if a kind ran short, fill with what is left so the day still has five rounds
        rest = [i for i in range(len(rounds)) if i not in order]
        daily = (order + rest)[:5]
    for r in rounds:
        r.pop("_loose", None)
    return {"v": 1, "day": day, "label": label, "rounds": rounds, "daily": daily}

