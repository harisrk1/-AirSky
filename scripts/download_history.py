"""
Download one day of adsb.lol history and extract the aircraft in AIRSKY's region.

adsb.lol publishes every day of global ADS-B data as a GitHub release in
`adsblol/globe_history_<YEAR>` (ODbL licence).  Each release is a ~3.5 GB tar
archive split into parts (`.tar.aa`, `.tar.ab`, …).  Inside are ~70,000
`traces/xx/trace_full_<hex>.json` files — one per aircraft — each a gzipped
JSON list of positions for that day.

This script:
  1. downloads the parts (resumable; skips parts already on disk),
  2. streams through the concatenated parts WITHOUT unpacking them to disk,
  3. keeps only positions inside the focus bounding box,
  4. carries forward the GPS-quality fields (NIC, NACp, …) which readsb only
     stores every few points,
  5. writes the result to `data/replay/adsb_<date>.parquet`.

Usage:
    python scripts/download_history.py --date 2025-06-17
    python scripts/download_history.py --date 2025-06-17 --skip-download   # parts already downloaded
    python scripts/download_history.py --date 2025-06-17 --delete-raw      # free 3.5 GB afterwards

Privacy: aircraft flagged in the adsb.lol database as LADD (owner asked not to be
displayed) or PIA (privacy ICAO address) are dropped.
"""

from __future__ import annotations

import argparse
import gzip
import io
import json
import multiprocessing as mp
import sys
import tarfile
import time
from collections.abc import Iterator
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from airsky.config import get_settings  # noqa: E402

RELEASE_URL = (
    "https://github.com/adsblol/globe_history_{year}/releases/download/"
    "v{dotted}-planes-readsb-prod-0/v{dotted}-planes-readsb-prod-0.tar.{part}"
)
PART_NAMES = [a + b for a in "abcdefgh" for b in "abcdefghijklmnopqrstuvwxyz"]  # aa, ab, …
DB_FLAG_PIA = 4
DB_FLAG_LADD = 8

SCHEMA = pa.schema([
    ("ts", pa.timestamp("ms")),          # UTC
    ("hex", pa.string()),
    ("callsign", pa.string()),
    ("aircraft_type", pa.string()),
    ("category", pa.string()),
    ("lat", pa.float64()),
    ("lon", pa.float64()),
    ("alt_baro", pa.int32()),            # feet; NULL when unknown; 0 + on_ground when on ground
    ("alt_geom", pa.int32()),            # feet (GPS altitude)
    ("gs", pa.float32()),                # ground speed, knots
    ("track", pa.float32()),             # degrees
    ("nic", pa.int8()),
    ("nac_p", pa.int8()),
    ("sil", pa.int8()),
    ("squawk", pa.string()),
    ("src_type", pa.string()),           # adsb_icao, mlat, tisb_icao, …
    ("on_ground", pa.bool_()),
    ("military", pa.bool_()),
])


# --------------------------------------------------------------------------- #
# 1. Download
# --------------------------------------------------------------------------- #
def download_parts(day: date, raw_dir: Path) -> list[Path]:
    raw_dir.mkdir(parents=True, exist_ok=True)
    dotted = day.strftime("%Y.%m.%d")
    parts: list[Path] = []
    with httpx.Client(follow_redirects=True, timeout=httpx.Timeout(60, read=300)) as client:
        for part in PART_NAMES:
            url = RELEASE_URL.format(year=day.year, dotted=dotted, part=part)
            dest = raw_dir / f"v{dotted}-planes-readsb-prod-0.tar.{part}"
            head = client.head(url)
            if head.status_code == 404:
                break
            head.raise_for_status()
            total = int(head.headers.get("content-length", 0))
            if total < 1000:  # GitHub answers tiny "Not Found" bodies for missing parts
                break
            have = dest.stat().st_size if dest.exists() else 0
            if have == total:
                print(f"  {dest.name}: already downloaded ({total / 1e9:.2f} GB)")
                parts.append(dest)
                continue
            print(f"  {dest.name}: downloading {total / 1e9:.2f} GB …")
            headers = {"Range": f"bytes={have}-"} if have else {}
            with client.stream("GET", url, headers=headers) as r, dest.open("ab" if have else "wb") as f:
                r.raise_for_status()
                done, t0 = have, time.time()
                for chunk in r.iter_bytes(1 << 20):
                    f.write(chunk)
                    done += len(chunk)
                    if time.time() - t0 > 5:
                        print(f"    {done / total:6.1%}", flush=True)
                        t0 = time.time()
            parts.append(dest)
    if not parts:
        raise SystemExit(f"No history release found for {day} (is the date too recent or wrong?)")
    return parts


def existing_parts(day: date, raw_dir: Path) -> list[Path]:
    dotted = day.strftime("%Y.%m.%d")
    parts = sorted(raw_dir.glob(f"v{dotted}-planes-readsb-prod-0.tar.*"))
    if not parts:
        raise SystemExit(f"No downloaded parts in {raw_dir}; run without --skip-download")
    return parts


# --------------------------------------------------------------------------- #
# 2. Stream through the split tar
# --------------------------------------------------------------------------- #
class ConcatReader(io.RawIOBase):
    """Read several files back-to-back as if they were one (the split tar parts)."""

    def __init__(self, paths: list[Path]) -> None:
        self._paths = list(paths)
        self._fh: io.BufferedReader | None = None

    def readable(self) -> bool:
        return True

    def readinto(self, b: Any) -> int:
        while True:
            if self._fh is None:
                if not self._paths:
                    return 0
                self._fh = open(self._paths.pop(0), "rb")  # noqa: SIM115
            n = self._fh.readinto(b)
            if n:
                return n
            self._fh.close()
            self._fh = None


def iter_traces(parts: list[Path]) -> Iterator[bytes]:
    stream = io.BufferedReader(ConcatReader(parts), buffer_size=8 << 20)
    with tarfile.open(fileobj=stream, mode="r|") as tar:
        for member in tar:
            if member.isfile() and "/trace_full_" in member.name:
                fh = tar.extractfile(member)
                if fh is not None:
                    yield fh.read()


# --------------------------------------------------------------------------- #
# 3. Parse one aircraft trace (runs in worker processes)
# --------------------------------------------------------------------------- #
_BBOX: tuple[float, float, float, float] = (0, 0, 0, 0)
_DAY: tuple[float, float] = (0.0, 0.0)  # [start, end) of the requested UTC day, epoch seconds


def _init_worker(bbox: tuple[float, float, float, float], day: tuple[float, float]) -> None:
    global _BBOX, _DAY
    _BBOX = bbox
    _DAY = day


def parse_trace(raw: bytes) -> dict[str, list[Any]] | None:
    lat_min, lat_max, lon_min, lon_max = _BBOX
    try:
        data = json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
    except (OSError, ValueError):
        return None
    db_flags = int(data.get("dbFlags") or 0)
    if db_flags & (DB_FLAG_PIA | DB_FLAG_LADD):
        return None
    trace = data.get("trace") or []
    # Fast reject: no point inside the box at all
    if not any(p[1] is not None and lat_min <= p[1] <= lat_max and lon_min <= p[2] <= lon_max for p in trace):
        return None

    base = float(data["timestamp"])
    hex_ = str(data.get("icao", "")).lower()
    ac_type = data.get("t") or ""
    military = bool(db_flags & 1)
    cols: dict[str, list[Any]] = {name: [] for name in SCHEMA.names}

    # readsb stores the full "details" object only every few points;
    # carry the last known values forward.
    nic = nac_p = sil = None
    callsign = squawk = category = ""
    for p in trace:
        det = p[8] if len(p) > 8 else None
        if det:
            nic = det.get("nic", nic)
            nac_p = det.get("nac_p", nac_p)
            sil = det.get("sil", sil)
            callsign = "".join(ch for ch in (det.get("flight") or callsign).strip().upper() if ch.isalnum())
            squawk = det.get("squawk", squawk) or ""
            category = det.get("category", category) or ""
        lat, lon = p[1], p[2]
        if lat is None or not (lat_min <= lat <= lat_max and lon_min <= lon <= lon_max):
            continue
        # Some traces start before the requested day; keep only that UTC day.
        if not (_DAY[0] <= base + p[0] < _DAY[1]):
            continue
        alt = p[3]
        on_ground = alt == "ground"
        cols["ts"].append(int((base + p[0]) * 1000))
        cols["hex"].append(hex_)
        cols["callsign"].append(callsign)
        cols["aircraft_type"].append(ac_type)
        cols["category"].append(category)
        cols["lat"].append(round(lat, 6))
        cols["lon"].append(round(lon, 6))
        cols["alt_baro"].append(0 if on_ground else (int(alt) if isinstance(alt, (int, float)) else None))
        geom = p[10] if len(p) > 10 else None
        cols["alt_geom"].append(int(geom) if isinstance(geom, (int, float)) else None)
        cols["gs"].append(p[4])
        cols["track"].append(p[5])
        cols["nic"].append(nic)
        cols["nac_p"].append(nac_p)
        cols["sil"].append(sil)
        cols["squawk"].append(squawk)
        cols["src_type"].append((p[9] if len(p) > 9 else None) or "")
        cols["on_ground"].append(on_ground)
        cols["military"].append(military)
    return cols if cols["ts"] else None


# --------------------------------------------------------------------------- #
# 4. Main
# --------------------------------------------------------------------------- #
def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--date", required=True, help="Day to fetch, YYYY-MM-DD (UTC)")
    ap.add_argument("--skip-download", action="store_true", help="Use parts already in data/raw/<date>/")
    ap.add_argument("--delete-raw", action="store_true", help="Delete the raw tar parts when done")
    ap.add_argument("--workers", type=int, default=max(1, (mp.cpu_count() or 2) - 1))
    args = ap.parse_args()

    s = get_settings()
    day = datetime.strptime(args.date, "%Y-%m-%d").date()
    raw_dir = s.data_path / "raw" / day.isoformat()
    out = s.replay_dir / f"adsb_{day.isoformat()}.parquet"
    out.parent.mkdir(parents=True, exist_ok=True)

    print(f"AIRSKY history extract for {day} — region lat {s.bbox_lat_min}..{s.bbox_lat_max}, "
          f"lon {s.bbox_lon_min}..{s.bbox_lon_max}")
    parts = existing_parts(day, raw_dir) if args.skip_download else download_parts(day, raw_dir)

    print(f"Extracting with {args.workers} worker(s) …")
    t0 = time.time()
    tmp = out.with_suffix(".parquet.tmp")
    writer = pq.ParquetWriter(tmp, SCHEMA, compression="zstd")
    seen = kept = rows = 0
    buffer: dict[str, list[Any]] = {name: [] for name in SCHEMA.names}

    def flush() -> None:
        nonlocal buffer
        if buffer["ts"]:
            writer.write_table(pa.table(buffer, schema=SCHEMA))
            buffer = {name: [] for name in SCHEMA.names}

    day_start = datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp()
    with mp.Pool(args.workers, initializer=_init_worker, initargs=(s.bbox, (day_start, day_start + 86400))) as pool:
        for cols in pool.imap_unordered(parse_trace, iter_traces(parts), chunksize=64):
            seen += 1
            if cols:
                kept += 1
                rows += len(cols["ts"])
                for k, v in cols.items():
                    buffer[k].extend(v)
                if len(buffer["ts"]) > 500_000:
                    flush()
            if seen % 5000 == 0:
                print(f"  {seen:>6} aircraft scanned · {kept} in region · {rows:,} positions "
                      f"· {time.time() - t0:.0f}s", flush=True)
    flush()
    writer.close()
    tmp.replace(out)

    print(f"Done: {kept} aircraft, {rows:,} positions → {out} ({out.stat().st_size / 1e6:.1f} MB) "
          f"in {time.time() - t0:.0f}s")
    print("Data © adsb.lol contributors, ODbL 1.0 — https://www.adsb.lol/")
    if args.delete_raw:
        for p in parts:
            p.unlink()
        print(f"Deleted raw parts in {raw_dir}")
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    (out.parent / f"adsb_{day.isoformat()}.txt").write_text(
        f"Source: adsb.lol globe_history_{day.year} v{day:%Y.%m.%d}-planes-readsb-prod-0\n"
        f"Licence: ODbL 1.0 (https://opendatacommons.org/licenses/odbl/1-0/)\n"
        f"Extracted: {stamp}\nRegion: {s.bbox}\nAircraft: {kept}\nPositions: {rows}\n"
    )


if __name__ == "__main__":
    main()
