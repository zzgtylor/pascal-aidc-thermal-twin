export type AppLang = 'zh' | 'en'

export type VisualStyleMode = 'cleanroom' | 'whitebox'

export type CameraStopId = 'hallOverview' | 'podBPlume' | 'roverFollow' | 'nocGallery'

export type FaultScenarioId =
  | 'NOMINAL'
  | 'RACK_B2_120KW_HOTSPOT'
  | 'CDU_03_PUMP_DEGRADATION'
  | 'POD_B_COOLANT_THROTTLE'

export type TelemetryHealthStatus = 'NOMINAL' | 'WARNING' | 'CRITICAL'

export type AidcPodId = 'A' | 'B'

export type EquipmentKind = 'rack' | 'cdu' | 'pdu' | 'amrDock' | 'other'

export interface EvaluatedShapeMesh {
  key: string
  primitive: 'box' | 'roundedBox' | 'cylinder' | 'ellipsoid'
  slotId: string
  color: string
  finish?: string
  size: [number, number, number]
  position: [number, number, number]
}

export interface ParsedWallOpening {
  id: string
  kind: 'door' | 'window'
  alongM: number
  width: number
  height: number
  sillHeight: number
}

export interface ParsedHallWall {
  id: string
  name: string
  start: [number, number]
  end: [number, number]
  thickness: number
  height: number
  color: string
  openings: ParsedWallOpening[]
}

export interface ParsedZoneFloor {
  id: string
  name: string
  polygon: Array<[number, number]>
  color: string
  isNocGallery: boolean
}

export interface ParsedSteelColumn {
  id: string
  name: string
  x: number
  z: number
  width: number
  depth: number
  height: number
  color: string
}

export interface ParsedEquipmentNode {
  id: string
  assetCode: string
  name: string
  kind: EquipmentKind
  pod?: AidcPodId
  x: number
  y: number
  z: number
  rotationY: number
  footprintX: number
  footprintZ: number
  heightY: number
  meshes: EvaluatedShapeMesh[]
}

export interface ParsedAidcScene {
  nodeCount: number
  levelName: string
  levelHeightM: number
  bounds: {
    minX: number
    maxX: number
    minZ: number
    maxZ: number
  }
  walls: ParsedHallWall[]
  zones: ParsedZoneFloor[]
  columns: ParsedSteelColumn[]
  equipment: ParsedEquipmentNode[]
  racks: ParsedEquipmentNode[]
  cdus: ParsedEquipmentNode[]
  pdus: ParsedEquipmentNode[]
  amrDock: ParsedEquipmentNode | null
}

export interface RackTelemetry {
  rackId: string
  pod: AidcPodId
  x: number
  z: number
  rotationY: number
  itLoadKw: number
  gpuJunctionC: number
  coolantInletC: number
  coolantOutletC: number
  flowLpm: number
  status: TelemetryHealthStatus
}

export interface CduTelemetry {
  cduId: string
  pod: AidcPodId
  x: number
  z: number
  rotationY: number
  pumpRpm: number
  primaryFlowLpm: number
  secondarySupplyC: number
  secondaryReturnC: number
  capacityPct: number
  status: TelemetryHealthStatus
}

export interface ThermalGridField {
  cols: number
  rows: number
  cellSizeM: number
  originX: number
  originZ: number
  temperaturesC: number[]
  minTempC: number
  maxTempC: number
  podAMaxTempC: number
  podBMaxTempC: number
  hotspotX: number
  hotspotZ: number
}

export interface HallTelemetryFrame {
  scenarioId: FaultScenarioId
  timestampIso: string
  tick: number
  source: 'deterministic-local' | 'fastapi-websocket'
  mqttTopic: string
  mqttConnected?: boolean
  totalItLoadMw: number
  facilityLoadMw: number
  pue: number
  coolingCapacityPct: number
  activeAlerts: string[]
  racks: RackTelemetry[]
  cdus: CduTelemetry[]
  thermalGrid: ThermalGridField
}

export interface GridCellCoord {
  col: number
  row: number
  x: number
  z: number
  tempC: number
}

export interface AstarRoverPathResult {
  start: [number, number]
  targetFocus: [number, number]
  targetFocusId: string
  goalCell: GridCellCoord
  baselineShortestPath: GridCellCoord[]
  thermalSafePath: GridCellCoord[]
  obstacleGrid: number[]
  cols: number
  rows: number
  cellSizeM: number
  originX: number
  originZ: number
  keepOutTempC: number
  distanceM: number
  baselineDistanceM: number
  rerouted: boolean
  avoidedHotCells: number
  maxPathTempC: number
  baselineMaxPathTempC: number
  targetStandOffM: number
}

export interface CameraStopSpec {
  id: CameraStopId
  code: string
  labelZh: string
  labelEn: string
  subtitleZh: string
  subtitleEn: string
  position: [number, number, number]
  target: [number, number, number]
}

export interface ScenarioMetadataSpec {
  id: FaultScenarioId
  labelZh: string
  labelEn: string
  badgeZh: string
  badgeEn: string
  summaryZh: string
  summaryEn: string
  focusAssetId: string
  severity: TelemetryHealthStatus
}
