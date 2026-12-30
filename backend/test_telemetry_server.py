from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import List, Tuple

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.telemetry_server import MQTT_TELEMETRY_TOPIC, create_telemetry_app


class RecordingMqttStub:
    def __init__(self) -> None:
        self.broker_url = "mqtt://127.0.0.1:1883"
        self.connected = True
        self.published_frames = 0
        self.messages: List[Tuple[str, str]] = []

    def publish_json(self, topic: str, payload_json: str) -> bool:
        self.messages.append((topic, payload_json))
        self.published_frames += 1
        return True


def test_health_endpoint_reports_16_racks_4_cdus_and_grid_dimensions() -> None:
    app = create_telemetry_app()
    client = TestClient(app)

    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["activeScenario"] == "NOMINAL"
    assert body["mqttTopic"] == MQTT_TELEMETRY_TOPIC
    assert body["gridCols"] == 48
    assert body["gridRows"] == 28
    assert body["rackCount"] == 16
    assert body["cduCount"] == 4


def test_scenario_post_raises_pod_b_hotspot_and_rejects_invalid_scenario() -> None:
    app = create_telemetry_app()
    client = TestClient(app)

    invalid_res = client.post("/api/scenario/UNKNOWN_FAULT")
    assert invalid_res.status_code == 400

    hotspot_res = client.post("/api/scenario/RACK_B2_120KW_HOTSPOT")
    assert hotspot_res.status_code == 200
    hotspot = hotspot_res.json()
    assert hotspot["scenarioId"] == "RACK_B2_120KW_HOTSPOT"
    assert hotspot["thermalGrid"]["podBMaxTempC"] > 48.0
    assert hotspot["thermalGrid"]["podAMaxTempC"] < 34.0

    cdu_res = client.post("/api/scenario/CDU_03_PUMP_DEGRADATION")
    assert cdu_res.status_code == 200
    cdu_frame = cdu_res.json()
    assert cdu_frame["scenarioId"] == "CDU_03_PUMP_DEGRADATION"
    assert cdu_frame["pue"] == 1.22
    assert cdu_frame["thermalGrid"]["podBMaxTempC"] > 48.0
    assert cdu_frame["thermalGrid"]["podAMaxTempC"] < 34.0


def test_websocket_streams_5hz_frames_and_publishes_mqtt_topic() -> None:
    app = create_telemetry_app()
    stub_mqtt = RecordingMqttStub()
    app.state.engine.mqtt = stub_mqtt
    client = TestClient(app)

    with client.websocket_connect("/ws/telemetry") as ws:
        raw_first = ws.receive_text()
        first = json.loads(raw_first)
        assert first["scenarioId"] == "NOMINAL"
        assert first["source"] == "fastapi-websocket"
        assert len(first["racks"]) == 16
        assert len(first["cdus"]) == 4
        assert len(first["thermalGrid"]["temperaturesC"]) == 48 * 28

        ws.send_text(
            json.dumps(
                {
                    "type": "set_scenario",
                    "scenarioId": "POD_B_COOLANT_THROTTLE",
                }
            )
        )
        raw_second = ws.receive_text()
        second = json.loads(raw_second)
        assert second["scenarioId"] == "POD_B_COOLANT_THROTTLE"
        assert second["thermalGrid"]["podBMaxTempC"] > 48.0
        assert second["thermalGrid"]["podAMaxTempC"] < 34.0

    assert stub_mqtt.published_frames >= 2
    assert stub_mqtt.messages[0][0] == "aidc/hall01/telemetry"


def test_unreachable_mqtt_broker_reports_disconnected_status() -> None:
    app = create_telemetry_app(broker_url="mqtt://127.0.0.1:65530")
    try:
        client = TestClient(app)
        res = client.get("/api/health")
        assert res.status_code == 200
        body = res.json()
        assert body["mqttBrokerConfigured"] is True
        assert body["mqttConnected"] is False
        assert body["mqttPublishedFrames"] == 0
    finally:
        app.state.engine.mqtt.shutdown()
