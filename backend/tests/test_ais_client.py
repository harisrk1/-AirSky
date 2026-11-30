"""Tests for the aisstream.io message parser (no network)."""

from __future__ import annotations

from airsky.config import Settings
from airsky.ingest.ais_client import ShipRegistry, parse_message, subscription

POSITION = {
    "MessageType": "PositionReport",
    "MetaData": {"MMSI": 463123456, "ShipName": "AL NOOR   ", "latitude": 24.8, "longitude": 66.9,
                 "time_utc": "2025-06-17 12:34:56.123456789 +0000 UTC"},
    "Message": {"PositionReport": {"Latitude": 24.8, "Longitude": 66.9, "Sog": 11.2, "Cog": 245.3,
                                   "TrueHeading": 511, "UserID": 463123456}},
}
STATIC = {"MessageType": "ShipStaticData", "MetaData": {"MMSI": 463123456},
          "Message": {"ShipStaticData": {"Name": "AL NOOR", "Type": 80}}}


def test_parse_position_and_static(settings: Settings) -> None:
    reg = ShipRegistry()
    assert parse_message(STATIC, reg, settings) is None
    row = parse_message(POSITION, reg, settings)
    assert row is not None
    assert row["mmsi"] == 463123456 and row["name"] == "AL NOOR" and row["ship_type"] == 80
    assert row["sog"] == 11.2 and row["heading"] is None  # 511 = not available
    assert row["ts"].isoformat() == "2025-06-17T12:34:56.123456"


def test_outside_region_and_invalid_skipped(settings: Settings) -> None:
    far = {**POSITION, "Message": {"PositionReport": {**POSITION["Message"]["PositionReport"],  # type: ignore[index]
                                                      "Latitude": 51.5, "Longitude": -0.1}}}
    assert parse_message(far, ShipRegistry(), settings) is None
    assert parse_message({"MessageType": "PositionReport", "MetaData": {}}, ShipRegistry(), settings) is None


def test_subscription_uses_bbox(settings: Settings) -> None:
    sub = subscription(settings.model_copy(update={"aisstream_api_key": "k"}))
    assert sub["BoundingBoxes"] == [[[5.0, 45.0], [40.0, 80.0]]]
    assert "PositionReport" in sub["FilterMessageTypes"]
