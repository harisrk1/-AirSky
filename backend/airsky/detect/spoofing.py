"""
6.2 / 6.3 GPS spoofing — positions that make no physical sense.

Aircraft (6.2)
  * implied speed between consecutive reports > 1,200 kt (and the jump > 5 nm)
  * |GPS altitude − pressure altitude| > 1,500 ft while NIC is low
  * several aircraft jumping to the same false spot → strong signal

Ships (6.3)
  * implied speed between consecutive AIS reports > 60 kn (and the jump > 1 nm)
  * reported position ≥ 2 km inland and not in a port
  * several ships reporting the same position → strong signal

Detectors receive a DataFrame of recent positions and only flag reports newer
than `since`, so each report is judged exactly once.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from airsky import places
from airsky.config import Settings
from airsky.geo import KM_PER_NM, haversine_km, haversine_km_np
from airsky.incidents import Observation


def _pairs(df: pd.DataFrame, id_col: str) -> pd.DataFrame:
    """Consecutive report pairs per entity with distance (nm), time gap (s) and implied speed (kt)."""
    d = df.sort_values([id_col, "t"]).reset_index(drop=True)
    same = d[id_col].eq(d[id_col].shift())
    d["prev_lat"] = d["lat"].shift()
    d["prev_lon"] = d["lon"].shift()
    d["prev_t"] = d["t"].shift()
    d = d[same].copy()
    d["dt"] = d["t"] - d["prev_t"]
    d = d[d["dt"] > 0]
    d["dist_nm"] = haversine_km_np(d["prev_lat"], d["prev_lon"], d["lat"], d["lon"]) / KM_PER_NM
    d["speed_kt"] = d["dist_nm"] / (d["dt"] / 3600.0)
    return d


def _cluster_sizes(points: pd.DataFrame, id_col: str, radius_km: float) -> pd.Series:
    """For each point, how many DIFFERENT entities have a point within radius_km."""
    if points.empty:
        return pd.Series(dtype=int)
    lat, lon, ids = points["lat"].to_numpy(), points["lon"].to_numpy(), points[id_col].to_numpy()
    out = []
    for i in range(len(points)):
        d = haversine_km_np(lat[i], lon[i], lat, lon)
        out.append(len(set(ids[d <= radius_km])))
    return pd.Series(out, index=points.index)


# --------------------------------------------------------------------------- #
# Aircraft
# --------------------------------------------------------------------------- #
def detect_air(df: pd.DataFrame, s: Settings, since: float) -> list[Observation]:
    """df columns: t, hex, callsign, lat, lon, alt_baro, alt_geom, nic, on_ground."""
    if df.empty:
        return []
    df = df[~df["on_ground"].fillna(False).astype(bool)]
    p = _pairs(df, "hex")
    jumps = p[(p["speed_kt"] > s.air_spoof_max_speed_kt) & (p["dist_nm"] > s.air_spoof_min_jump_nm) & (p["t"] > since)]

    # Altitude check: GPS-minus-baro altitude normally sits at a steady, aircraft-specific offset
    # (it can be 2,000+ ft on a hot day). Spoofing shows up as a sudden CHANGE of that offset while
    # GPS integrity is low — so compare against the aircraft's own baseline from good-NIC reports.
    d = df.assign(offset=df["alt_geom"] - df["alt_baro"])
    good = d[d["nic"].notna() & (d["nic"] >= s.jam_nic_threshold) & d["offset"].notna()]
    base = good.groupby("hex")["offset"].agg(["median", "count"])
    base = base[base["count"] >= 3]["median"]
    new = d[(d["t"] > since) & d["offset"].notna() & d["hex"].isin(base.index)].copy()
    if new.empty:
        altbad = new.assign(shift=pd.Series(dtype=float))
    else:
        new["shift"] = (new["offset"].astype(float) - new["hex"].map(base).astype(float)).abs()
        low_nic = new["nic"].notna() & (new["nic"] < s.jam_nic_threshold)
        altbad = new[(new["shift"] > s.air_spoof_alt_diff_ft) & (low_nic | (not s.air_spoof_alt_requires_low_nic))]
        # a single odd altitude report is noise — it must persist for at least two reports
        altbad = altbad[altbad.groupby("hex")["hex"].transform("size") >= 2]

    if jumps.empty and altbad.empty:
        return []
    clusters = _cluster_sizes(jumps, "hex", s.air_spoof_cluster_km) if not jumps.empty else pd.Series(dtype=int)

    # Aircraft that all jumped to the same spot are one event: group them under one key.
    group_key: dict[str, str] = {}
    if not jumps.empty:
        big = jumps[clusters >= s.air_spoof_cluster_min_aircraft]
        for _, r in big.iterrows():
            group_key.setdefault(r["hex"], f"spoof_air:cluster:{round(r['lat'], 1)}:{round(r['lon'], 1)}")

    # group once instead of filtering the whole frame for every aircraft (much faster in busy windows)
    flagged = set(jumps["hex"]) | set(altbad["hex"])
    rows_by = {k: g for k, g in df[df["hex"].isin(flagged)].groupby("hex")}
    jumps_by = {k: g for k, g in jumps.groupby("hex")}
    alt_by = {k: g for k, g in altbad.groupby("hex")}
    _EMPTY_JUMPS, _EMPTY_ALT = jumps.iloc[0:0], altbad.iloc[0:0]

    obs: list[Observation] = []
    for hex_id in sorted(flagged):
        j = jumps_by.get(hex_id, _EMPTY_JUMPS)
        a = alt_by.get(hex_id, _EMPTY_ALT)
        rows = rows_by[hex_id].sort_values("t")
        callsign = str(rows["callsign"].dropna().iloc[-1]) if rows["callsign"].notna().any() else ""
        reasons, details = [], {"hex": hex_id, "callsign": callsign}
        conf = 0.0
        if not j.empty:
            first = j.iloc[0]
            lat, lon = float(first["prev_lat"]), float(first["prev_lon"])  # last plausible position
            k = j["speed_kt"].idxmax()
            details |= {"max_jump_nm": round(float(j.loc[k, "dist_nm"]), 1),
                        "max_speed_kt": round(float(j.loc[k, "speed_kt"])),
                        "jumps": len(j), "spoofed_lat": float(j.loc[k, "lat"]), "spoofed_lon": float(j.loc[k, "lon"])}
            reasons.append(f"Position jumped {details['max_jump_nm']:,.0f} nm in {j.loc[k, 'dt']:.0f} s "
                           f"(implied {details['max_speed_kt']:,} kt; limit {s.air_spoof_max_speed_kt:,.0f})")
            conf = 0.45 + min(0.1, 0.03 * (len(j) - 1))
            jn = rows[rows["t"].isin(j["t"])]["nic"]
            if jn.notna().any() and (jn < s.jam_nic_threshold).any():
                conf += 0.2
                reasons.append(f"GPS integrity was low at the time (NIC {int(jn.min())})")
            csize = int(clusters.loc[j.index].max()) if not clusters.empty else 1
            details["cluster_size"] = csize
            if csize >= s.air_spoof_cluster_min_aircraft:
                conf += 0.2
                reasons.append(f"{csize} aircraft jumped to the same spot (within {s.air_spoof_cluster_km:g} km)")
        else:
            last = a.iloc[-1]
            lat, lon = float(last["lat"]), float(last["lon"])
            conf = 0.4
        if not a.empty:
            mx = float(a["shift"].max())
            details["max_alt_diff_ft"] = round(mx)
            reasons.append(f"GPS altitude moved {mx:,.0f} ft away from its normal offset to barometric altitude "
                           "while GPS integrity was low")
            conf += 0.15
        if hex_id in group_key:
            details["grouped"] = True
        obs.append(Observation(
            type="spoof_air", key=group_key.get(hex_id, f"spoof_air:{hex_id}"),
            ts=float(max(j["t"].max() if not j.empty else 0,
                                                                     a["t"].max() if not a.empty else 0)),
            lat=lat, lon=lon, confidence=min(conf, 0.95), reasons=reasons,
            entities=[{"kind": "aircraft", "id": hex_id, "label": callsign or hex_id}], details=details,
            start_ts=float(min(j["t"].min() if not j.empty else np.inf, a["t"].min() if not a.empty else np.inf)),
        ))
    return obs


# --------------------------------------------------------------------------- #
# Ships
# --------------------------------------------------------------------------- #
def _inland_km(lat: float, lon: float) -> float:
    return places.distance_to_coast_km(lat, lon) if places.is_on_land(lat, lon) else 0.0


def ship_anomalies(df: pd.DataFrame, s: Settings, since: float) -> pd.DataFrame:
    """Per-report anomaly table: rows of df newer than `since` that are jumps and/or on land."""
    if df.empty:
        return df.assign(jump=False, on_land=False)
    p = _pairs(df, "mmsi")
    p["jump"] = (p["speed_kt"] > s.sea_spoof_max_speed_kt) & (p["dist_nm"] > s.sea_spoof_min_jump_nm)
    new = df[df["t"] > since].copy()
    new = new.merge(p[["mmsi", "t", "jump", "dist_nm", "speed_kt", "dt", "prev_lat", "prev_lon"]],
                    on=["mmsi", "t"], how="left")
    new["jump"] = new["jump"].fillna(False).astype(bool)
    land = places.on_land_mask(new["lat"].to_numpy(), new["lon"].to_numpy())
    if land.any():
        idx = np.where(land)[0]
        in_port = places.port_mask(new["lat"].to_numpy()[idx], new["lon"].to_numpy()[idx], s.port_radius_km)
        inland = np.array([_inland_km(new["lat"].iat[i], new["lon"].iat[i]) for i in idx])
        keep = (~in_port) & (inland >= s.sea_on_land_min_inland_km)
        land_flag = np.zeros(len(new), dtype=bool)
        land_flag[idx[keep]] = True
        new["inland_km"] = 0.0
        new.loc[new.index[idx], "inland_km"] = inland
    else:
        land_flag = np.zeros(len(new), dtype=bool)
        new["inland_km"] = 0.0
    new["on_land"] = land_flag
    return new[new["jump"] | new["on_land"]]


def detect_sea(df: pd.DataFrame, s: Settings, since: float) -> list[Observation]:
    """df columns: t, mmsi, name, lat, lon, sog."""
    if df.empty:
        return []
    bad = ship_anomalies(df, s, since)
    if bad.empty:
        return []
    clusters = _cluster_sizes(bad, "mmsi", s.sea_spoof_cluster_km)
    big = bad[clusters >= s.sea_spoof_cluster_min_ships]
    group_key = {int(r["mmsi"]): f"spoof_sea:cluster:{round(r['lat'], 1)}:{round(r['lon'], 1)}" for _, r in big.iterrows()}
    obs: list[Observation] = []
    hist_by = {k: h for k, h in df[df["mmsi"].isin(set(bad["mmsi"]))].groupby("mmsi")}
    for mmsi, g in bad.groupby("mmsi"):
        hist = hist_by[mmsi].sort_values("t")
        name = str(hist["name"].dropna().iloc[-1]).strip() if hist["name"].notna().any() else ""
        # last plausible position = the last report before the first anomaly that was not itself anomalous
        first_t = float(g["t"].min())
        bad_t = set(g["t"])
        before = hist[(hist["t"] < first_t) & (~hist["t"].isin(bad_t))]
        if not before.empty:
            lat, lon = float(before["lat"].iloc[-1]), float(before["lon"].iloc[-1])
        else:
            first_jump = g[g["jump"]]
            if not first_jump.empty and pd.notna(first_jump["prev_lat"].iloc[0]):
                lat, lon = float(first_jump["prev_lat"].iloc[0]), float(first_jump["prev_lon"].iloc[0])
            else:
                lat, lon = float(g["lat"].iloc[0]), float(g["lon"].iloc[0])
        reasons: list[str] = []
        details: dict[str, Any] = {"mmsi": int(mmsi), "name": name}
        conf = 0.0
        jumps = g[g["jump"]]
        if not jumps.empty:
            k = jumps["speed_kt"].idxmax()
            details |= {"max_jump_nm": round(float(jumps.loc[k, "dist_nm"]), 1),
                        "max_speed_kt": round(float(jumps.loc[k, "speed_kt"])), "jumps": len(jumps)}
            reasons.append(f"AIS position jumped {details['max_jump_nm']:,.1f} nm in {jumps.loc[k, 'dt']:.0f} s "
                           f"(implied {details['max_speed_kt']:,} kn; limit {s.sea_spoof_max_speed_kt:g})")
            conf = 0.45 + min(0.15, 0.03 * (len(jumps) - 1))
        land = g[g["on_land"]]
        if not land.empty:
            details |= {"on_land": True, "inland_km": round(float(land["inland_km"].max()), 1),
                        "spoofed_lat": float(land["lat"].iloc[-1]), "spoofed_lon": float(land["lon"].iloc[-1])}
            reasons.append(f"Reported {details['inland_km']:,.0f} km inland, away from any port")
            conf = max(conf, 0.45) + 0.2
        csize = int(clusters.loc[g.index].max()) if not clusters.empty else 1
        details["cluster_size"] = csize
        if csize >= s.sea_spoof_cluster_min_ships:
            conf += 0.2
            reasons.append(f"{csize} ships reported the same position (within {s.sea_spoof_cluster_km:g} km)")
        details.setdefault("spoofed_lat", float(g["lat"].iloc[-1]))
        details.setdefault("spoofed_lon", float(g["lon"].iloc[-1]))
        if int(mmsi) in group_key:
            details["grouped"] = True
            details.pop("name", None)
            details.pop("mmsi", None)
        obs.append(Observation(
            type="spoof_sea", key=group_key.get(int(mmsi), f"spoof_sea:{int(mmsi)}"), ts=float(g["t"].max()),
            start_ts=first_t,
            lat=lat, lon=lon, confidence=min(conf, 0.95), reasons=reasons,
            entities=[{"kind": "ship", "id": int(mmsi), "label": name or str(mmsi)}], details=details,
        ))
    return obs


def flag_ship_track(rows: list[dict[str, Any]], s: Settings) -> list[str | None]:
    """Explain anomalies along one vessel's track (used by the vessel detail panel)."""
    flags: list[str | None] = [None] * len(rows)
    prev = None
    for i, r in enumerate(rows):
        msgs = []
        if prev is not None:
            dt = (r["ts"] - prev["ts"]).total_seconds()
            if dt > 0:
                d_nm = haversine_km(prev["lat"], prev["lon"], r["lat"], r["lon"]) / KM_PER_NM
                kt = d_nm / (dt / 3600)
                if kt > s.sea_spoof_max_speed_kt and d_nm > s.sea_spoof_min_jump_nm:
                    msgs.append(f"jumped {d_nm:,.1f} nm (implied {kt:,.0f} kn)")
        if places.is_on_land(r["lat"], r["lon"]) and not places.in_port(r["lat"], r["lon"], s.port_radius_km):
            inland = places.distance_to_coast_km(r["lat"], r["lon"])
            if inland >= s.sea_on_land_min_inland_km:
                msgs.append(f"reported {inland:,.0f} km inland")
        flags[i] = "; ".join(msgs) or None
        prev = r
    return flags
