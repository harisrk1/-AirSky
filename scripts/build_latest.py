"""
Prepare the most recent published day of REAL adsb.lol data for the public site.

adsb.lol publishes every day of global ADS-B as a GitHub release (ODbL) the day after.
This script, run once a day by .github/workflows/daily.yml (or by hand):

  1. finds the newest day that is published (yesterday, or up to a few days back),
  2. downloads it and keeps only AIRSKY's region (scripts/download_history.py),
  3. keeps the same 12:00–24:00 UTC window as the story's day, thinned to one position per
     aircraft every 30 seconds (like data/samples), and
  4. runs AIRSKY's detectors over it and writes the `latest` dataset (scripts/export_demo.py).

Usage:
    python scripts/build_latest.py --out frontend/public/demo            # newest published day
    python scripts/build_latest.py --out frontend/public/demo --date 2026-12-27
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import duckdb
import httpx

ROOT = Path(__file__).resolve().parents[1]
RELEASE = (
    "https://github.com/adsblol/globe_history_{y}/releases/download/"
    "v{d}-planes-readsb-prod-0/v{d}-planes-readsb-prod-0.tar.aa"
)


def published(day: date) -> bool:
    """Is this day's archive out yet? (a HEAD request on its first part)"""
    url = RELEASE.format(y=day.year, d=day.strftime("%Y.%m.%d"))
    try:
        r = httpx.head(url, follow_redirects=True, timeout=30)
    except httpx.HTTPError:
        return False
    return r.status_code == 200


def newest_published(today: date, back: int = 4) -> date:
    for k in range(1, back + 1):
        day = today - timedelta(days=k)
        if published(day):
            return day
    raise SystemExit(f"No adsb.lol day published in the last {back} days")


def thin(src: Path, dst: Path, day: date) -> int:
    """12:00–24:00 UTC, one position per aircraft per 30 s (the first in each 30 s bucket)."""
    lo = datetime(day.year, day.month, day.day, 12, tzinfo=UTC)
    hi = lo + timedelta(hours=12)
    dst.parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.execute("SET TimeZone = 'UTC'")
    con.execute(
        f"""
        COPY (
          SELECT * FROM read_parquet('{src.as_posix()}')
          WHERE ts >= TIMESTAMP '{lo:%Y-%m-%d %H:%M:%S}' AND ts < TIMESTAMP '{hi:%Y-%m-%d %H:%M:%S}'
          QUALIFY row_number() OVER (PARTITION BY hex, floor(epoch(ts) / 30) ORDER BY ts) = 1
          ORDER BY ts
        ) TO '{dst.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )
    n = con.execute(f"SELECT count(*) FROM read_parquet('{dst.as_posix()}')").fetchone()
    return int(n[0]) if n else 0


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True, help="The demo data folder, e.g. frontend/dist-demo/demo")
    ap.add_argument("--date", default=None, help="Day to use, YYYY-MM-DD (UTC); default: newest published")
    ap.add_argument("--print-date", action="store_true", help="Only print the newest published day and stop")
    args = ap.parse_args()

    day = date.fromisoformat(args.date) if args.date else newest_published(datetime.now(UTC).date())
    if args.print_date:
        print(day)
        return
    print(f"Latest real day: {day}", flush=True)
    small = ROOT / "data" / "latest" / f"adsb_{day}_latest.parquet"
    if small.exists():
        print(f"Using {small} (already prepared)", flush=True)
    else:
        full = ROOT / "data" / "replay" / f"adsb_{day}.parquet"
        if not full.exists():
            subprocess.run([sys.executable, str(ROOT / "scripts" / "download_history.py"),
                            "--date", str(day), "--delete-raw"], check=True)
        n = thin(full, small, day)
        print(f"Thinned to {n:,} positions → {small}", flush=True)
        if n < 1000:
            raise SystemExit(f"Only {n} positions for {day}: not publishing a near-empty day")
    label = f"Real data · {day:%d %b %Y} · 12:00–24:00 UTC (30 s sample)"
    subprocess.run([sys.executable, str(ROOT / "scripts" / "export_demo.py"), "--out", args.out,
                    "--only", "latest", "--latest", str(small), "--latest-label", label], check=True)


if __name__ == "__main__":
    main()
