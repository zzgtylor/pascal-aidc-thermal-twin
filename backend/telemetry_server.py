from __future__ import annotations

import asyncio
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Literal, Optional, Tuple
from urllib.parse import urlparse

import uvicorn
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

try:
    import paho.mqtt.client as mqtt_client
except ImportError:
    mqtt_client = None

FaultScenarioLiteral = Literal[
    "NOMINAL",
    "RACK_B2_120KW_HOTSPOT",
    "CDU_03_PUMP_DEGRADATION",
    "POD_B_COOLANT_THROTTLE",
]
HealthStatusLiteral = Literal["NOMINAL", "WARNING", "CRITICAL"]
PodLiteral = Literal["A", "B"]

VALID_SCENARIOS: Tuple[FaultScenarioLiteral, ...] = (
    "NOMINAL",
    "RACK_B2_120KW_HOTSPOT",
    "CDU_03_PUMP_DEGRADATION",
    "POD_B_COOLANT_THROTTLE",
)

THERMAL_GRID_COLS = 48
THERMAL_GRID_ROWS = 28
THERMAL_CELL_SIZE_M = 0.5
THERMAL_ORIGIN_X = -12.0
THERMAL_ORIGIN_Z = -8.0
COLD_AISLE_BASELINE_C = 21.0
MQTT_TELEMETRY_TOPIC = "aidc/hall01/telemetry"
RACK_LOAD_OFFSETS_KW = (-3.0, -1.0, 1.0, 3.0, -2.0, 2.0, -1.0, 1.0)

MANIFEST_PATH = (
    Path(__file__).resolve().parent.parent / "public" / "data" / "aidc-mcp-manifest.json"
)


class RackPlacementRecord(BaseModel):
    id: str
    x: float
    z: float
    rot: float


class CduPlacementRecord(BaseModel):
    id: str
    x: float
    z: float
    rot: float


class RackTelemetryModel(BaseModel):
    rackId: str
    pod: PodLiteral
    x: float
    z: float
    rotationY: float
    itLoadKw: float
    gpuJunctionC: float
    coolantInletC: float
    coolantOutletC: float
    flowLpm: float
    status: HealthStatusLiteral


class CduTelemetryModel(BaseModel):
    cduId: str
    pod: PodLiteral
    x: float
    z: float
    rotationY: float
    pumpRpm: int
    primaryFlowLpm: float
    secondarySupplyC: float
    secondaryReturnC: float
    capacityPct: int
    status: HealthStatusLiteral


class ThermalGridFieldModel(BaseModel):
    cols: int
    rows: int
    cellSizeM: float
    originX: float
    originZ: float
    temperaturesC: List[float]
    minTempC: float
    maxTempC: float
    podAMaxTempC: float
    podBMaxTempC: float
    hotspotX: float
    hotspotZ: float


class HallTelemetryFrameModel(BaseModel):
    scenarioId: FaultScenarioLiteral
    timestampIso: str
    tick: int
    source: Literal["deterministic-local", "fastapi-websocket"]
    mqttTopic: str
    mqttConnected: bool = False
    totalItLoadMw: float
    facilityLoadMw: float
    pue: float
    coolingCapacityPct: int
    activeAlerts: List[str]
    racks: List[RackTelemetryModel]
    cdus: List[CduTelemetryModel]
    thermalGrid: ThermalGridFieldModel


class HealthResponseModel(BaseModel):
    status: str
    activeScenario: FaultScenarioLiteral
    tick: int
    streamHz: float
    mqttTopic: str
    mqttBrokerConfigured: bool
    mqttConnected: bool
    mqttPublishedFrames: int
    gridCols: int
    gridRows: int
    rackCount: int
    cduCount: int


def clamp_value(value: float, lower: float, upper: float) -> float:
    return max(lower, min(upper, value))


def cell_to_world_center(col: int, row: int) -> Tuple[float, float]:
    return (
        THERMAL_ORIGIN_X + (col + 0.5) * THERMAL_CELL_SIZE_M,
        THERMAL_ORIGIN_Z + (row + 0.5) * THERMAL_CELL_SIZE_M,
    )


def load_manifest_placements() -> Tuple[List[RackPlacementRecord], List[CduPlacementRecord]]:
    raw = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    racks = [RackPlacementRecord(**item) for item in raw["racks"]]
    cdus = [CduPlacementRecord(**item) for item in raw["cdus"]]
    racks.sort(key=lambda r: (r.id[:6], int(r.id[6:])))
    cdus.sort(key=lambda c: c.id)
    return racks, cdus


class MqttTelemetryPublisher:
    def __init__(self, broker_url: Optional[str]) -> None:
        self.broker_url = (broker_url or "").strip()
        self.connected = False
        self.published_frames = 0
        self._client = None
        if self.broker_url and mqtt_client is not None:
            self._connect_broker(self.broker_url)

    def _connect_broker(self, raw_url: str) -> None:
        normalized = raw_url if "://" in raw_url else f"mqtt://{raw_url}"
        parsed = urlparse(normalized)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or 1883
        try:
            callback_version = getattr(mqtt_client, "CallbackAPIVersion", None)
            if callback_version is not None:
                client = mqtt_client.Client(callback_version.VERSION2)

                def on_connect(_c: object, _u: object, _f: object, reason_code: object, _p: object = None) -> None:
                    self.connected = int(getattr(reason_code, "value", reason_code)) == 0

                def on_disconnect(_c: object, _u: object, *_rest: object) -> None:
                    self.connected = False

                client.on_connect = on_connect
                client.on_disconnect = on_disconnect
            else:
                client = mqtt_client.Client()

                def on_connect_v1(_c: object, _u: object, _f: object, rc: int) -> None:
                    self.connected = rc == 0

                def on_disconnect_v1(_c: object, _u: object, _rc: int) -> None:
                    self.connected = False

                client.on_connect = on_connect_v1
                client.on_disconnect = on_disconnect_v1
            client.connect_async(host, port, keepalive=30)
            client.loop_start()
            self._client = client
        except Exception:
            self._client = None
            self.connected = False

    def publish_json(self, topic: str, payload_json: str) -> bool:
        if self._client is None or not self.connected:
            return False
        try:
            info = self._client.publish(topic, payload_json, qos=0)
            if getattr(info, "rc", 0) != 0:
                return False
            self.published_frames += 1
            return True
        except Exception:
            self.connected = False
            return False

    def shutdown(self) -> None:
        if self._client is not None:
            try:
                self._client.loop_stop()
                self._client.disconnect()
            except Exception:
                pass
            self._client = None
            self.connected = False


def resolve_pue(scenario_id: FaultScenarioLiteral) -> float:
    mapping: Dict[FaultScenarioLiteral, float] = {
        "NOMINAL": 1.09,
        "RACK_B2_120KW_HOTSPOT": 1.16,
        "CDU_03_PUMP_DEGRADATION": 1.22,
        "POD_B_COOLANT_THROTTLE": 1.26,
    }
    return mapping[scenario_id]


def build_cdu_telemetry(
    cdus: List[CduPlacementRecord],
    scenario_id: FaultScenarioLiteral,
    tick: int,
) -> List[CduTelemetryModel]:
    results: List[CduTelemetryModel] = []
    for idx, cdu in enumerate(cdus):
        wave = 0.0 if tick == 0 else math.sin(tick * 0.3 + idx * 1.1) * 0.12
        pod: PodLiteral = "A" if cdu.x < 0 else "B"
        pump_rpm = 3150.0
        primary_flow = 640.0
        supply_c = 23.4
        return_c = 34.8
        capacity_pct = 72.0
        status: HealthStatusLiteral = "NOMINAL"

        if scenario_id == "RACK_B2_120KW_HOTSPOT" and cdu.id == "CDU-03":
            pump_rpm = 3580.0
            primary_flow = 708.0
            supply_c = 24.1
            return_c = 39.8
            capacity_pct = 89.0
            status = "WARNING"
        elif scenario_id == "CDU_03_PUMP_DEGRADATION":
            if cdu.id == "CDU-03":
                pump_rpm = 1420.0
                primary_flow = 242.0
                supply_c = 34.6
                return_c = 55.2
                capacity_pct = 98.0
                status = "CRITICAL"
            elif cdu.id == "CDU-04":
                pump_rpm = 3690.0
                primary_flow = 736.0
                supply_c = 25.4
                return_c = 41.6
                capacity_pct = 94.0
                status = "WARNING"
        elif scenario_id == "POD_B_COOLANT_THROTTLE" and pod == "B":
            pump_rpm = 2160.0 if cdu.id == "CDU-03" else 2230.0
            primary_flow = 336.0 if cdu.id == "CDU-03" else 352.0
            supply_c = 32.9 if cdu.id == "CDU-03" else 32.3
            return_c = 52.4 if cdu.id == "CDU-03" else 51.2
            capacity_pct = 97.0 if cdu.id == "CDU-03" else 95.0
            status = "CRITICAL"

        results.append(
            CduTelemetryModel(
                cduId=cdu.id,
                pod=pod,
                x=cdu.x,
                z=cdu.z,
                rotationY=cdu.rot,
                pumpRpm=int(round(pump_rpm + wave * 18.0)),
                primaryFlowLpm=round(primary_flow + wave * 4.0, 1),
                secondarySupplyC=round(supply_c + wave * 0.2, 1),
                secondaryReturnC=round(return_c + wave * 0.25, 1),
                capacityPct=int(clamp_value(round(capacity_pct + wave), 10, 100)),
                status=status,
            )
        )
    return results


def build_rack_telemetry(
    racks: List[RackPlacementRecord],
    scenario_id: FaultScenarioLiteral,
    tick: int,
) -> List[RackTelemetryModel]:
    results: List[RackTelemetryModel] = []
    for idx, rack in enumerate(racks):
        pod: PodLiteral = "A" if rack.x < 0 else "B"
        pod_idx = idx % 8
        offset = RACK_LOAD_OFFSETS_KW[pod_idx]
        wave = 0.0 if tick == 0 else math.sin(tick * 0.28 + idx * 0.65) * 0.14
        it_load = 105.0 + offset
        inlet_c = 23.6
        flow_lpm = 142.0
        outlet_c = 35.1 + offset * 0.18
        gpu_c = 61.4 + offset * 0.35
        status: HealthStatusLiteral = "NOMINAL"

        if scenario_id == "RACK_B2_120KW_HOTSPOT" and pod == "B":
            if rack.id == "RACK-B2":
                it_load = 124.8
                inlet_c = 24.5
                flow_lpm = 58.0
                outlet_c = 58.8
                gpu_c = 93.8
                status = "CRITICAL"
            elif rack.id in ("RACK-B1", "RACK-B3"):
                it_load = 117.6
                inlet_c = 24.3
                flow_lpm = 116.0
                outlet_c = 43.6
                gpu_c = 75.4
                status = "WARNING"
            else:
                it_load = 108.5
                outlet_c = 36.4
                gpu_c = 63.2
        elif scenario_id == "CDU_03_PUMP_DEGRADATION" and pod == "B":
            if rack.z < 0:
                extra = 1.8 if rack.id in ("RACK-B2", "RACK-B3") else 0.0
                it_load = 117.2 + extra
                inlet_c = 34.8
                flow_lpm = 68.0 - extra * 2.0
                outlet_c = 56.4 + extra
                gpu_c = 90.8 + extra * 1.4
                status = "CRITICAL"
            else:
                it_load = 109.4
                inlet_c = 26.6
                flow_lpm = 115.0
                outlet_c = 41.2
                gpu_c = 72.8
                status = "WARNING"
        elif scenario_id == "POD_B_COOLANT_THROTTLE" and pod == "B":
            row_boost = 1.9 if rack.z < 0 else 0.6
            it_load = 114.5 + row_boost
            inlet_c = 32.7
            flow_lpm = 78.0 - row_boost * 2.0
            outlet_c = 54.6 + row_boost
            gpu_c = 88.9 + row_boost * 1.2
            status = "CRITICAL"

        results.append(
            RackTelemetryModel(
                rackId=rack.id,
                pod=pod,
                x=rack.x,
                z=rack.z,
                rotationY=rack.rot,
                itLoadKw=round(it_load + wave * 0.3, 1),
                gpuJunctionC=round(gpu_c + wave * 0.4, 1),
                coolantInletC=round(inlet_c + wave * 0.15, 1),
                coolantOutletC=round(outlet_c + wave * 0.3, 1),
                flowLpm=round(flow_lpm + wave * 0.8, 1),
                status=status,
            )
        )
    return results


def solve_thermal_grid(
    racks: List[RackTelemetryModel],
    cdus: List[CduTelemetryModel],
) -> ThermalGridFieldModel:
    total = THERMAL_GRID_COLS * THERMAL_GRID_ROWS
    excess = [0.0] * total
    next_excess = [0.0] * total
    source_target = [0.0] * total
    source_gain = [0.0] * total
    cooling_sink = [0.0] * total
    south_advection = [0.0] * total

    for row in range(THERMAL_GRID_ROWS):
        for col in range(THERMAL_GRID_COLS):
            idx = row * THERMAL_GRID_COLS + col
            x, z = cell_to_world_center(col, row)

            sink = 0.085
            if -2.1 <= x <= 2.1:
                sink = 0.36
            elif z >= 1.9:
                sink = 0.36
            elif x >= 9.35:
                sink = 0.34
            elif x < -2.1 and (z < -3.1 or z > 1.4):
                sink = 0.28
            elif 2.6 <= x <= 8.4 and z < -2.6:
                sink = 0.032
            cooling_sink[idx] = sink
            south_advection[idx] = 0.26 if (2.2 <= x <= 8.8 and z <= 0.6) else 0.06

            target_delta = 0.0
            pull_gain = 0.0

            for rack in racks:
                rear_z = rack.z + (0.65 if abs(rack.rotationY) < 1.0 else -0.65)
                dist_rear_sq = (x - rack.x) ** 2 + (z - rear_z) ** 2
                nominal_warmth = (rack.itLoadKw / 105.0) * 8.4 * math.exp(-dist_rear_sq / 1.15)
                if nominal_warmth > target_delta:
                    target_delta = nominal_warmth
                    pull_gain = max(pull_gain, 0.26)

                fault_excess = max(0.0, rack.coolantOutletC - 37.5)
                if fault_excess > 0.5:
                    dist_rack_sq = (x - rack.x) ** 2 + (z - rack.z) ** 2
                    core_delta = (16.5 + fault_excess * 1.48) * math.exp(-dist_rack_sq / 1.18)
                    if core_delta > target_delta:
                        target_delta = core_delta
                        pull_gain = max(pull_gain, 0.52)

                    if -7.85 <= z <= rack.z + 0.2:
                        south_span = clamp_value((rack.z - z) / 5.8, 0.0, 1.0)
                        plume_width_sq = 1.18 + south_span * 0.36
                        dx_sq = (x - rack.x) ** 2
                        axial_decay = 1.0 - south_span * 0.08
                        plume_delta = (
                            (16.2 + fault_excess * 1.42)
                            * axial_decay
                            * math.exp(-dx_sq / plume_width_sq)
                        )
                        if plume_delta > target_delta:
                            target_delta = plume_delta
                            pull_gain = max(pull_gain, 0.48)

            for cdu in cdus:
                cdu_fault = max(0.0, cdu.secondaryReturnC - 40.5)
                if cdu_fault > 0.5 and x < 9.35:
                    dist_cdu_sq = (x - cdu.x) ** 2 + (z - cdu.z) ** 2
                    cdu_delta = (11.5 + cdu_fault * 1.62) * math.exp(-dist_cdu_sq / 1.05)
                    if cdu_delta > target_delta:
                        target_delta = cdu_delta
                        pull_gain = max(pull_gain, 0.42)

            source_target[idx] = target_delta
            source_gain[idx] = pull_gain
            excess[idx] = target_delta * 0.7

    diffusion_rate = 0.14
    for _ in range(56):
        for row in range(THERMAL_GRID_ROWS):
            north_row = min(THERMAL_GRID_ROWS - 1, row + 1)
            south_row = max(0, row - 1)
            for col in range(THERMAL_GRID_COLS):
                west_col = max(0, col - 1)
                east_col = min(THERMAL_GRID_COLS - 1, col + 1)
                idx = row * THERMAL_GRID_COLS + col

                center = excess[idx]
                north = excess[north_row * THERMAL_GRID_COLS + col]
                south = excess[south_row * THERMAL_GRID_COLS + col]
                west = excess[row * THERMAL_GRID_COLS + west_col]
                east = excess[row * THERMAL_GRID_COLS + east_col]

                laplacian = north + south + west + east - 4.0 * center
                upwind_advect = south_advection[idx] * (north - center)
                source_term = source_gain[idx] * max(0.0, source_target[idx] - center)
                sink_term = cooling_sink[idx] * center

                next_excess[idx] = clamp_value(
                    center + diffusion_rate * laplacian + upwind_advect + source_term - sink_term,
                    0.0,
                    47.0,
                )
        excess, next_excess = next_excess, excess

    temperatures_c = [0.0] * total
    min_temp = float("inf")
    max_temp = float("-inf")
    pod_a_max = float("-inf")
    pod_b_max = float("-inf")
    hotspot_x = 0.0
    hotspot_z = 0.0

    for row in range(THERMAL_GRID_ROWS):
        for col in range(THERMAL_GRID_COLS):
            idx = row * THERMAL_GRID_COLS + col
            x, z = cell_to_world_center(col, row)
            temp = round(COLD_AISLE_BASELINE_C + excess[idx], 2)
            temperatures_c[idx] = temp
            if temp < min_temp:
                min_temp = temp
            if temp > max_temp:
                max_temp = temp
                hotspot_x = x
                hotspot_z = z
            if x < 0:
                if temp > pod_a_max:
                    pod_a_max = temp
            else:
                if temp > pod_b_max:
                    pod_b_max = temp

    return ThermalGridFieldModel(
        cols=THERMAL_GRID_COLS,
        rows=THERMAL_GRID_ROWS,
        cellSizeM=THERMAL_CELL_SIZE_M,
        originX=THERMAL_ORIGIN_X,
        originZ=THERMAL_ORIGIN_Z,
        temperaturesC=temperatures_c,
        minTempC=min_temp,
        maxTempC=max_temp,
        podAMaxTempC=pod_a_max,
        podBMaxTempC=pod_b_max,
        hotspotX=hotspot_x,
        hotspotZ=hotspot_z,
    )


def build_active_alerts(
    scenario_id: FaultScenarioLiteral,
    racks: List[RackTelemetryModel],
    cdus: List[CduTelemetryModel],
    pod_b_max: float,
) -> List[str]:
    if scenario_id == "NOMINAL":
        return ["ALL_PODS_NOMINAL · Direct-to-chip PG25 loop delta-T 11.5C"]
    alerts: List[str] = []
    for cdu in cdus:
        if cdu.status != "NOMINAL":
            alerts.append(
                f"{cdu.cduId} {cdu.status} · {cdu.pumpRpm} RPM · Return {cdu.secondaryReturnC}C"
            )
    for rack in racks:
        if rack.status == "CRITICAL":
            alerts.append(
                f"{rack.rackId} CRITICAL · {rack.itLoadKw}kW · Outlet {rack.coolantOutletC}C · GPU {rack.gpuJunctionC}C"
            )
    alerts.append(f"POD-B PLUME PEAK {pod_b_max:.1f}C · AMR A* Keep-Out Active")
    return alerts[:5]


class AidcTelemetryEngineState:
    def __init__(self, broker_url: Optional[str] = None) -> None:
        self.racks, self.cdus = load_manifest_placements()
        self.active_scenario: FaultScenarioLiteral = "NOMINAL"
        self.tick = 0
        self.stream_hz = 5.0
        resolved_broker = broker_url if broker_url is not None else os.getenv("MQTT_BROKER_URL", "")
        self.mqtt = MqttTelemetryPublisher(resolved_broker)

    def set_scenario(self, scenario_id: str) -> FaultScenarioLiteral:
        if scenario_id not in VALID_SCENARIOS:
            raise ValueError(f"Unsupported scenario: {scenario_id}")
        self.active_scenario = scenario_id
        return self.active_scenario

    def next_frame(self, advance_tick: bool = True) -> HallTelemetryFrameModel:
        if advance_tick:
            self.tick += 1
        current_tick = self.tick
        cdus = build_cdu_telemetry(self.cdus, self.active_scenario, current_tick)
        racks = build_rack_telemetry(self.racks, self.active_scenario, current_tick)
        grid = solve_thermal_grid(racks, cdus)

        total_it_mw = round(sum(r.itLoadKw for r in racks) / 1000.0, 3)
        pue = resolve_pue(self.active_scenario)
        facility_mw = round(total_it_mw * pue, 3)
        avg_cap = int(round(sum(c.capacityPct for c in cdus) / max(1, len(cdus))))

        frame = HallTelemetryFrameModel(
            scenarioId=self.active_scenario,
            timestampIso=datetime.now(timezone.utc).isoformat(),
            tick=current_tick,
            source="fastapi-websocket",
            mqttTopic=MQTT_TELEMETRY_TOPIC,
            mqttConnected=self.mqtt.connected,
            totalItLoadMw=total_it_mw,
            facilityLoadMw=facility_mw,
            pue=pue,
            coolingCapacityPct=avg_cap,
            activeAlerts=build_active_alerts(
                self.active_scenario, racks, cdus, grid.podBMaxTempC
            ),
            racks=racks,
            cdus=cdus,
            thermalGrid=grid,
        )
        self.mqtt.publish_json(MQTT_TELEMETRY_TOPIC, frame.model_dump_json())
        return frame


def create_telemetry_app(broker_url: Optional[str] = None) -> FastAPI:
    engine = AidcTelemetryEngineState(broker_url=broker_url)
    application = FastAPI(title="AIDC 1.92MW GB200 Thermal Telemetry Server", version="1.0.0")
    application.state.engine = engine

    application.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.get("/api/health", response_model=HealthResponseModel)
    async def get_health() -> HealthResponseModel:
        return HealthResponseModel(
            status="ok",
            activeScenario=engine.active_scenario,
            tick=engine.tick,
            streamHz=engine.stream_hz,
            mqttTopic=MQTT_TELEMETRY_TOPIC,
            mqttBrokerConfigured=bool(engine.mqtt.broker_url),
            mqttConnected=engine.mqtt.connected,
            mqttPublishedFrames=engine.mqtt.published_frames,
            gridCols=THERMAL_GRID_COLS,
            gridRows=THERMAL_GRID_ROWS,
            rackCount=len(engine.racks),
            cduCount=len(engine.cdus),
        )

    @application.get("/api/telemetry", response_model=HallTelemetryFrameModel)
    async def get_telemetry_snapshot() -> HallTelemetryFrameModel:
        return engine.next_frame(advance_tick=False)

    @application.post("/api/scenario/{scenario_id}", response_model=HallTelemetryFrameModel)
    async def switch_scenario(scenario_id: str) -> HallTelemetryFrameModel:
        try:
            engine.set_scenario(scenario_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return engine.next_frame(advance_tick=True)

    @application.websocket("/ws/telemetry")
    async def stream_telemetry(websocket: WebSocket) -> None:
        await websocket.accept()
        interval_sec = 1.0 / engine.stream_hz
        try:
            while True:
                frame = engine.next_frame(advance_tick=True)
                await websocket.send_text(frame.model_dump_json())
                try:
                    incoming = await asyncio.wait_for(
                        websocket.receive_text(), timeout=interval_sec
                    )
                    payload = json.loads(incoming)
                    if isinstance(payload, dict) and payload.get("type") == "set_scenario":
                        requested = str(payload.get("scenarioId", ""))
                        if requested in VALID_SCENARIOS:
                            engine.set_scenario(requested)
                except asyncio.TimeoutError:
                    continue
        except WebSocketDisconnect:
            return

    return application


app = create_telemetry_app()

if __name__ == "__main__":
    port = int(os.getenv("AIDC_PORT", "8765"))
    host = os.getenv("AIDC_HOST", "127.0.0.1")
    uvicorn.run(app, host=host, port=port)
