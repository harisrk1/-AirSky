"""API smoke tests against an in-memory database (no network, no background engine loops)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from airsky.main import create_app
from tests.conftest import T0, add_aircraft, add_ships


def _client(monkeypatch) -> TestClient:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("AIRSKY_MODE", "replay")
    monkeypatch.setenv("AIRSKY_DB_IN_MEMORY", "true")
    monkeypatch.setenv("AIRSKY_REPLAY_FILE", "does-not-exist.parquet")
    from airsky.config import get_settings

    get_settings.cache_clear()
    return TestClient(create_app())


def test_health_status_and_track(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    with _client(monkeypatch) as c:
        assert c.get("/health").json()["status"] == "ok"
        st = c.get("/api/status").json()
        assert st["mode"] == "replay"
        db = c.app.state.engine.db  # type: ignore[attr-defined]
        add_aircraft(db, [{"t": 15 * k, "hex": "abc123", "lat": 25.0, "lon": 56.0 + 0.03 * k,
                           "nic": 8 if k < 3 else 0, "nac_p": 9 if k < 3 else 0} for k in range(6)])
        add_ships(db, [{"t": 60 * k, "mmsi": 463000001, "lat": 24.5, "lon": 60.0 + 0.003 * k} for k in range(5)])
        tr = c.get("/api/track/aircraft/ABC123", params={"start": (T0 - 60) * 1000, "end": (T0 + 600) * 1000}).json()
        assert tr["kind"] == "aircraft" and tr["id"] == "abc123" and len(tr["points"]) == 6
        assert tr["first_degraded"] == (T0 + 45) * 1000
        ac = c.get("/api/aircraft", params={"at": (T0 + 80) * 1000, "window": 300}).json()
        assert ac["count"] == 1 and ac["aircraft"][0]["degraded"] is True
        sh = c.get("/api/ships", params={"at": (T0 + 300) * 1000}).json()
        assert sh["count"] == 1 and sh["ships"][0]["type_label"] == "Cargo"
        jam = c.get("/api/jamming", params={"start": T0 * 1000, "end": (T0 + 900) * 1000}).json()
        assert sum(jam["counts"].values()) == len(jam["cells"]) == 1
        st2 = c.get("/api/track/ship/463000001", params={"start": (T0 - 60) * 1000, "end": (T0 + 600) * 1000}).json()
        assert st2["kind"] == "ship" and len(st2["points"]) == 5
        assert c.get("/api/incidents/nope").status_code == 404
        brief = c.get("/api/brief", params={"end": (T0 + 3600) * 1000}).json()
        assert "findings" in brief and brief["mode"] == "replay"
    get = __import__("airsky.config", fromlist=["get_settings"]).get_settings
    get.cache_clear()
