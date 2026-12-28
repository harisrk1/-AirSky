"""The daily 'latest day' preparation (scripts/build_latest.py): window and thinning."""

from __future__ import annotations

import importlib.util
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("build_latest", ROOT / "scripts" / "build_latest.py")
assert spec and spec.loader
build_latest = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_latest)


def test_thin_keeps_the_evening_window_at_one_position_per_30_s(tmp_path: Path) -> None:
    day = date(2026, 12, 27)
    noon = datetime(2026, 12, 27, 12, tzinfo=UTC)
    rows = [
        ("aaa111", noon - timedelta(hours=1)),        # before the window: dropped
        ("aaa111", noon + timedelta(seconds=1)),       # first in its 30 s bucket: kept
        ("aaa111", noon + timedelta(seconds=12)),      # same bucket: dropped
        ("aaa111", noon + timedelta(seconds=31)),      # next bucket: kept
        ("bbb222", noon + timedelta(seconds=12)),      # another aircraft, same bucket: kept
        ("aaa111", noon + timedelta(hours=12)),        # midnight belongs to the next day: dropped
    ]
    src = tmp_path / "full.parquet"
    con = duckdb.connect()
    con.execute("SET TimeZone = 'UTC'")
    con.execute("CREATE TABLE p (hex VARCHAR, ts TIMESTAMP)")
    con.executemany("INSERT INTO p VALUES (?, ?)", [(h, t.replace(tzinfo=None)) for h, t in rows])
    con.execute(f"COPY p TO '{src.as_posix()}' (FORMAT PARQUET)")

    dst = tmp_path / "out" / "latest.parquet"
    assert build_latest.thin(src, dst, day) == 3
    kept = con.execute(f"SELECT hex, ts FROM read_parquet('{dst.as_posix()}') ORDER BY ts, hex").fetchall()
    assert [h for h, _ in kept] == ["aaa111", "bbb222", "aaa111"]
    assert min(t for _, t in kept) >= noon.replace(tzinfo=None)


def test_newest_published_steps_back_until_a_day_exists(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    out = {date(2026, 12, 26)}
    monkeypatch.setattr(build_latest, "published", lambda d: d in out)
    assert build_latest.newest_published(date(2026, 12, 28)) == date(2026, 12, 26)
