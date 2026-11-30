"""
AIRSKY configuration.

Every setting can be overridden with an environment variable (or a line in the
`.env` file at the repo root) using the prefix ``AIRSKY_``.  For example::

    AIRSKY_MODE=replay
    AIRSKY_JAM_NIC_THRESHOLD=6

All detection thresholds live here, in one place, with a comment explaining
what each one does and why it has the default it has.  If you want to tune the
detectors, this is the only file you should need to touch.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/airsky/config.py -> repo root is three levels up
REPO_ROOT = Path(__file__).resolve().parents[2]
PACKAGE_DIR = Path(__file__).resolve().parent

Mode = Literal["live", "replay", "mock"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="AIRSKY_",
        env_file=(str(REPO_ROOT / ".env"), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # ------------------------------------------------------------------ #
    # General
    # ------------------------------------------------------------------ #
    # live   = poll real ADS-B APIs + aisstream.io (needs internet; AIS needs a key)
    # replay = replay a downloaded adsb.lol history day (see scripts/download_history.py)
    # mock   = fully synthetic sky + sea with scripted test events (no internet, no keys)
    mode: Mode = "mock"

    # Where DuckDB and downloaded data live.  Relative paths are resolved from the repo root.
    data_dir: Path = Path("data")
    # Empty = one database per mode (airsky_live.duckdb, airsky_replay.duckdb, airsky_mock.duckdb)
    # so real and simulated data are never mixed.
    db_filename: str = ""
    # Use ":memory:" to keep everything in RAM (handy for demos / tests).
    db_in_memory: bool = False

    # Focus region: Pakistan, the Arabian Sea and the Gulf routes.
    bbox_lat_min: float = 5.0
    bbox_lat_max: float = 40.0
    bbox_lon_min: float = 45.0
    bbox_lon_max: float = 80.0

    # Raw positions are kept for this many days (incidents are kept forever).
    retention_days: float = 7.0

    # H3 resolution used for jamming / coverage cells.  Resolution 4 cells are
    # ~1,770 km² (edge ~22 km) — similar in size to the hexes on gpsjam.org.
    h3_resolution: int = 4

    # Allowed browser origins for the API (the Vite dev server by default).
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    # ------------------------------------------------------------------ #
    # Simulation clock (mock + replay)
    # ------------------------------------------------------------------ #
    # How much faster than real time the simulated clock runs after start-up.
    # 1 = real time.  Mock mode backfills history instantly, then runs at this speed.
    sim_speed: float = 1.0
    # Mock mode: how many hours of history to generate at start-up so dark-ship and
    # rendezvous incidents (which need hours of data) already exist when you open the app.
    # The scripted scenario repeats every 8 h; with 7.5 h the signature air+sea event is
    # in progress at start-up and new incidents keep appearing live after that.
    mock_backfill_hours: float = 7.5
    # Random seed for the synthetic generators — same seed, same world.
    mock_seed: int = 7
    # How many synthetic aircraft / ships to keep in the sky / at sea.
    mock_aircraft: int = 170
    mock_ships: int = 220

    # Replay mode: which Parquet file(s) to load (produced by scripts/download_history.py).
    # Empty = load every file in data/replay/.
    replay_file: str = ""
    # Replay mode: add synthetic ships (no free historical AIS exists).  They carry NO
    # injected incidents, so nothing fake is mixed into a real day.
    replay_synthetic_ships: bool = True

    # ------------------------------------------------------------------ #
    # Live ADS-B polling
    # ------------------------------------------------------------------ #
    # Sources tried in this order.  adsb.lol is primary; adsb.fi is the fallback
    # (adsb.fi is for non-commercial use only).  airplanes.live now requires
    # contacting them for access, so it is not enabled by default.
    adsb_sources: list[str] = ["adsblol", "adsbfi"]
    # Optional adsb.lol API key (sent as `x-api-key`).  Without a key adsb.lol allows
    # 500 requests/day per IP; a free feeder key raises this to 7,200/day.
    adsblol_api_key: str = ""
    # Requests/day AIRSKY allows itself on adsb.lol (kept below the real limit so the
    # quota is never fully used).  Raise this if you have a key.
    adsblol_daily_budget: int = 450
    # Minimum seconds between two requests to adsb.fi (their public limit is 1 req/s).
    adsbfi_min_interval_s: float = 2.0
    # Target time between full sweeps of all poll points.
    adsb_poll_interval_s: float = 60.0
    # Points polled with a radius query (lat, lon, radius_nm, label).  250 nm is the
    # API maximum.  These cover the busy parts of the region; add more if you have budget.
    adsb_poll_points: list[tuple[float, float, int, str]] = [
        (25.0, 67.0, 250, "Karachi / Sindh coast"),
        (25.3, 60.5, 250, "Gwadar / Makran coast"),
        (25.8, 55.5, 250, "Strait of Hormuz / Dubai"),
        (22.0, 58.5, 250, "Muscat / Gulf of Oman"),
        (31.5, 72.5, 250, "Lahore / Islamabad"),
        (19.5, 72.5, 250, "Mumbai / west India coast"),
        (17.0, 63.0, 250, "Central Arabian Sea"),
        (27.5, 50.5, 250, "Doha / Bahrain / Gulf"),
    ]
    http_timeout_s: float = 20.0

    # ------------------------------------------------------------------ #
    # Live AIS (aisstream.io)
    # ------------------------------------------------------------------ #
    aisstream_api_key: str = ""
    aisstream_url: str = "wss://stream.aisstream.io/v0/stream"
    # If live mode has no AIS key, fill the sea layer with synthetic ships (clearly
    # labelled SIMULATED in the UI) instead of leaving it empty.
    live_mock_ships_without_key: bool = False

    # ------------------------------------------------------------------ #
    # Engine timing
    # ------------------------------------------------------------------ #
    # How often (simulated seconds) new positions are generated / pushed in mock mode.
    tick_seconds: float = 5.0
    # How often (simulated seconds) the detectors run.
    detect_interval_s: float = 60.0
    # How often (wall seconds) a live snapshot is pushed to browsers over the WebSocket.
    push_interval_s: float = 2.0

    # ------------------------------------------------------------------ #
    # 6.1 Jamming (aircraft GPS quality)
    # ------------------------------------------------------------------ #
    # ADS-B aircraft broadcast how good their GPS position is:
    #   NIC  (Navigation Integrity Category, 0–11): containment radius. 7 ≈ <0.2 NM, 8 ≈ <0.1 NM.
    #   NACp (Navigation Accuracy Category for position, 0–11): 8 ≈ <93 m, 9 ≈ <30 m.
    # Healthy airliners almost always report NIC ≥ 7 and NACp ≥ 8 (usually 8–10).
    # When GPS is jammed, both drop sharply — often to 0.  An aircraft report is
    # "degraded" when NIC < jam_nic_threshold OR NACp < jam_nacp_threshold.
    # These match the starting values in the AIRSKY build plan and the common
    # practice of public GPS-interference maps (NACp < 8).
    jam_nic_threshold: int = 7
    jam_nacp_threshold: int = 8
    # An aircraft counts as degraded in a cell (for one window) when at least this
    # share of its reports in that cell were degraded.  0.5 = "most of the time".
    # Counting each aircraft once per cell stops one plane with many reports from
    # dominating, and the share stops a single bad message from flagging it.
    jam_aircraft_degraded_share: float = 0.5
    # Live window length and the step between windows (minutes).
    jam_window_minutes: float = 15.0
    jam_step_minutes: float = 5.0
    # Cells with fewer aircraft than this are shown as `no_data` — NOT as "no jamming".
    jam_min_aircraft: int = 3
    # Ratio thresholds:  <low → none,  low..medium → low,  medium..high → medium,  ≥high → high
    jam_level_low: float = 0.02
    jam_level_medium: float = 0.10
    jam_level_high: float = 0.30
    # The MAP shows every cell, but an INCIDENT (alert) needs stronger evidence:
    # at least this many degraded aircraft in the area, so one odd transponder
    # cannot raise an alarm on its own.
    jam_incident_min_degraded: int = 3
    # An open incident only stays open while its area still has at least this many
    # degraded aircraft (a single plane with old avionics cannot keep an alert alive).
    jam_incident_keep_degraded: int = 2
    # A jamming incident closes after this many consecutive windows without it.
    jam_close_after_windows: int = 3

    # ------------------------------------------------------------------ #
    # 6.2 Spoofing (aircraft)
    # ------------------------------------------------------------------ #
    # Airliners cruise at ~450–500 kt; even with a 200 kt tailwind nothing civilian
    # exceeds ~700 kt ground speed.  1,200 kt between two consecutive reports means
    # the reported position jumped.
    air_spoof_max_speed_kt: float = 1200.0
    # Ignore tiny jumps (decoder noise / timestamp jitter) shorter than this.
    air_spoof_min_jump_nm: float = 5.0
    # GPS (geometric) and pressure (barometric) altitude differ by a steady, weather-dependent
    # offset — often 2,000+ ft at cruise on a hot Gulf summer day (seen in the real 17 June 2025
    # data).  So AIRSKY learns each aircraft's own normal offset from its good-NIC reports and
    # flags a CHANGE of more than this many feet, combined with low NIC.
    air_spoof_alt_diff_ft: float = 1500.0
    air_spoof_alt_requires_low_nic: bool = True
    # "Many aircraft snapping to the same false spot": this many aircraft whose jump
    # destinations fall within `air_spoof_cluster_km` of each other within one window.
    air_spoof_cluster_min_aircraft: int = 3
    air_spoof_cluster_km: float = 5.0
    # Flags for the same aircraft within this many minutes are merged into one incident.
    spoof_merge_minutes: float = 30.0

    # ------------------------------------------------------------------ #
    # 6.3 Spoofing (ships)
    # ------------------------------------------------------------------ #
    # Even fast ferries rarely exceed ~45 kn; 60 kn implied speed = position jump.
    sea_spoof_max_speed_kt: float = 60.0
    sea_spoof_min_jump_nm: float = 1.0
    # A ship position counts as "on land" only if it is at least this far inland
    # (km).  The 1:10m coastline is only accurate to a few hundred metres, and ships
    # in docks and rivers are legitimately "on land" on a coarse map.
    sea_on_land_min_inland_km: float = 2.0
    # Ports are excluded from the on-land check within this radius (km).
    port_radius_km: float = 8.0
    # Several ships reporting (nearly) the same false position at the same time.
    sea_spoof_cluster_min_ships: int = 3
    sea_spoof_cluster_km: float = 2.0

    # ------------------------------------------------------------------ #
    # 6.4 Cross-domain confirmation
    # ------------------------------------------------------------------ #
    # Air and sea incidents are linked when they are in the same H3 cell or its
    # neighbours (ring size below, at `h3_resolution`) AND overlap in time ± this window.
    cross_ring: int = 1
    cross_time_minutes: float = 30.0

    # ------------------------------------------------------------------ #
    # 6.5 Dark ships
    # ------------------------------------------------------------------ #
    # Silence longer than this (hours) is suspicious...
    dark_silence_hours: float = 2.0
    # ...but only for ships that were "reporting regularly": at least this many reports
    # in the `dark_history_hours` before they went silent...
    dark_min_prior_reports: int = 5
    dark_history_hours: float = 3.0
    # "Regularly" also means steady: in the last hour before going quiet, no gap between
    # reports longer than this.  Ships drifting out of receiver range get patchy first —
    # that pattern is a coverage gap, not a transponder being switched off.
    dark_max_prior_gap_minutes: float = 5.0
    # A ship that was only ever heard occasionally (median gap between its reports longer
    # than this) was at the edge of coverage all along — its silence proves nothing.
    dark_max_typical_interval_s: float = 300.0
    # ...and only if coverage was good: at least this many OTHER ships were received
    # near the last position (same H3 cell + `dark_coverage_ring` neighbours) during
    # the silence.  Otherwise it is a coverage gap, not a dark ship.
    dark_coverage_min_ships: int = 2
    dark_coverage_ring: int = 1
    # Ships that went silent inside a port are not flagged (they often switch off in port).
    dark_ignore_in_port: bool = True

    # ------------------------------------------------------------------ #
    # 6.6 Rendezvous (ship-to-ship meetings at sea)
    # ------------------------------------------------------------------ #
    rdv_max_distance_m: float = 500.0
    rdv_max_speed_kt: float = 2.0
    rdv_min_duration_minutes: float = 60.0
    # Must be further than this from the nearest coast (nautical miles)...
    rdv_min_offshore_nm: float = 20.0
    # ...and not inside a known anchorage (see static_data/ports.json).
    # Time slices used to test "still together" (minutes).
    rdv_slice_minutes: float = 10.0
    # How far back the detector looks each run (hours).
    rdv_lookback_hours: float = 4.0

    # ------------------------------------------------------------------ #
    # 6.7 Emergencies over water
    # ------------------------------------------------------------------ #
    emergency_squawks: list[str] = ["7700", "7600"]
    emergency_nearest_ships: int = 5
    # Only ships heard within this many minutes are listed as "nearby".
    emergency_ship_max_age_minutes: float = 30.0

    # ------------------------------------------------------------------ #
    # Display
    # ------------------------------------------------------------------ #
    # The UI shows Pakistan Standard Time (UTC+5); the database stores UTC.
    display_tz_name: str = "PKT"
    display_tz_offset_hours: float = 5.0

    # ------------------------------------------------------------------ #
    # Derived helpers
    # ------------------------------------------------------------------ #
    @property
    def data_path(self) -> Path:
        p = self.data_dir
        return p if p.is_absolute() else REPO_ROOT / p

    @property
    def db_path(self) -> str:
        if self.db_in_memory:
            return ":memory:"
        return str(self.data_path / (self.db_filename or f"airsky_{self.mode}.duckdb"))

    @property
    def replay_dir(self) -> Path:
        return self.data_path / "replay"

    @property
    def bbox(self) -> tuple[float, float, float, float]:
        """(lat_min, lat_max, lon_min, lon_max)"""
        return (self.bbox_lat_min, self.bbox_lat_max, self.bbox_lon_min, self.bbox_lon_max)

    def in_bbox(self, lat: float, lon: float) -> bool:
        return self.bbox_lat_min <= lat <= self.bbox_lat_max and self.bbox_lon_min <= lon <= self.bbox_lon_max

    public_fields: tuple[str, ...] = Field(
        default=(
            "mode", "bbox_lat_min", "bbox_lat_max", "bbox_lon_min", "bbox_lon_max", "h3_resolution",
            "jam_nic_threshold", "jam_nacp_threshold", "jam_window_minutes", "jam_min_aircraft",
            "jam_level_low", "jam_level_medium", "jam_level_high", "air_spoof_max_speed_kt",
            "air_spoof_alt_diff_ft", "sea_spoof_max_speed_kt", "cross_time_minutes", "dark_silence_hours",
            "rdv_max_distance_m", "rdv_max_speed_kt", "rdv_min_duration_minutes", "rdv_min_offshore_nm",
            "emergency_squawks", "display_tz_name", "display_tz_offset_hours", "sim_speed",
        ),
        exclude=True,
    )

    def public(self) -> dict[str, object]:
        """Settings that are safe to show in the browser (never API keys)."""
        return {k: getattr(self, k) for k in self.public_fields}


@lru_cache
def get_settings() -> Settings:
    return Settings()
