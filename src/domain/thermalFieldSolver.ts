import type {
  CameraStopId,
  CameraStopSpec,
  CduTelemetry,
  FaultScenarioId,
  HallTelemetryFrame,
  ParsedAidcScene,
  RackTelemetry,
  ScenarioMetadataSpec,
  TelemetryHealthStatus,
} from './types'

export const THERMAL_GRID_COLS = 48
export const THERMAL_GRID_ROWS = 28
export const THERMAL_CELL_SIZE_M = 0.5
export const THERMAL_ORIGIN_X = -12
export const THERMAL_ORIGIN_Z = -8
export const COLD_AISLE_BASELINE_C = 21.0
export const MQTT_TELEMETRY_TOPIC = 'aidc/hall01/telemetry'

export const AUTHOR_CONTACTS = {
  xHandle: '@ZzgTylor',
  xUrl: 'https://x.com/ZzgTylor',
  email: 'fiee973939@gmail.com',
  emailUrl: 'mailto:fiee973939@gmail.com',
  phoneDisplay: '+1 (448) 442-6128',
  whatsappUrl: 'https://wa.me/14484426128',
} as const

export const SCENARIO_CATALOG: Record<FaultScenarioId, ScenarioMetadataSpec> = {
  NOMINAL: {
    id: 'NOMINAL',
    labelZh: '标准液冷稳态运行',
    labelEn: 'Nominal Liquid-Cooled Steady State',
    badgeZh: '1.68 MW · PUE 1.09',
    badgeEn: '1.68 MW · PUE 1.09',
    summaryZh: '16 机柜 GB200 NVL72 负载均衡，4 台 600kW CDU 供液 23.4°C，双区最高温度均低于 31°C。',
    summaryEn: '16 GB200 NVL72 racks balanced at 105kW avg, 4x 600kW CDUs supplying 23.4C PG25 coolant.',
    focusAssetId: 'PATROL-EAST',
    severity: 'NOMINAL',
  },
  RACK_B2_120KW_HOTSPOT: {
    id: 'RACK_B2_120KW_HOTSPOT',
    labelZh: 'RACK-B2 125kW 支路微堵热斑',
    labelEn: 'RACK-B2 120kW+ Manifold Hotspot',
    badgeZh: 'RACK-B2 异常 · PUE 1.16',
    badgeEn: 'RACK-B2 CRIT · PUE 1.16',
    summaryZh: 'RACK-B2 满载超频且冷板支路流量骤降至 58 L/min，排风羽流封锁南侧主通道，触发 AMR A* 北向绕行。',
    summaryEn: 'RACK-B2 surges to 124.8kW with cold-plate flow drop to 58 L/min, venting hot plume across South aisle.',
    focusAssetId: 'RACK-B2',
    severity: 'CRITICAL',
  },
  CDU_03_PUMP_DEGRADATION: {
    id: 'CDU_03_PUMP_DEGRADATION',
    labelZh: 'CDU-03 变频主泵气蚀降级',
    labelEn: 'CDU-03 Primary Pump Degradation',
    badgeZh: 'CDU-03 降级 · PUE 1.22',
    badgeEn: 'CDU-03 CRIT · PUE 1.22',
    summaryZh: 'CDU-03 主泵转速跌至 1420 RPM，Pod B 南排 RACK-B1..B4 回液飙升至 58°C，AMR 自动锁定安全视距检测位。',
    summaryEn: 'CDU-03 VFD pump cavitates to 1420 RPM, heating Pod B South row above 56C and forcing AMR reroute.',
    focusAssetId: 'CDU-03',
    severity: 'CRITICAL',
  },
  POD_B_COOLANT_THROTTLE: {
    id: 'POD_B_COOLANT_THROTTLE',
    labelZh: 'Pod B 一次侧冷冻水阀节流',
    labelEn: 'Pod B Primary Coolant Throttle',
    badgeZh: 'Pod B 过热 · PUE 1.26',
    badgeEn: 'POD-B CRIT · PUE 1.26',
    summaryZh: '东区一次侧冷冻水总管压差不足，CDU-03/04 换热受限，Pod B 全排 8 机柜温升超限，Pod A 维持 <31°C 隔离运行。',
    summaryEn: 'Primary chilled-water header valve throttles CDU-03 & CDU-04; Pod B rises >54C while Pod A stays <31C.',
    focusAssetId: 'CDU-03',
    severity: 'CRITICAL',
  },
}

export const SCENARIO_ORDER: FaultScenarioId[] = [
  'NOMINAL',
  'RACK_B2_120KW_HOTSPOT',
  'CDU_03_PUMP_DEGRADATION',
  'POD_B_COOLANT_THROTTLE',
]

export const CAMERA_STOPS: Record<CameraStopId, CameraStopSpec> = {
  hallOverview: {
    id: 'hallOverview',
    code: '01',
    labelZh: '01 全景高机位总览',
    labelEn: '01 Elevated Hall Overview',
    subtitleZh: '1.92MW 双集群液冷大厅与 A* 巡检全局视角',
    subtitleEn: 'Full 1.92MW dual-pod hall & A* corridor overview',
    position: [-13.8, 8.2, -11.2],
    target: [0.6, 1.0, -0.8],
  },
  podBPlume: {
    id: 'podBPlume',
    code: '02',
    labelZh: '02 Pod B 热羽流与 CDU-03',
    labelEn: '02 Pod B Thermal Plume & CDU-03',
    subtitleZh: '聚焦东侧 GB200 故障热斑、体素热柱与安全驻车点',
    subtitleEn: 'Close-up on Pod B volumetric thermal plume & CDU-03',
    position: [5.2, 3.8, -8.4],
    target: [5.6, 1.25, -1.6],
  },
  roverFollow: {
    id: 'roverFollow',
    code: '03',
    labelZh: '03 AMR 巡检车 A* 跟随视角',
    labelEn: '03 AMR Rover A* Follow Cam',
    subtitleZh: '实时跟随激光雷达双热像仪巡检机器人动态避障',
    subtitleEn: 'Dynamic chase camera tracking the LiDAR thermal AMR',
    position: [-7.5, 3.1, -7.2],
    target: [-4.0, 0.7, -3.5],
  },
  nocGallery: {
    id: 'nocGallery',
    code: '04',
    labelZh: '04 北侧 NOC 玻璃观察廊',
    labelEn: '04 North NOC Glass Observation',
    subtitleZh: '透过北侧隔音双层观察窗俯视双排液冷算力集群',
    subtitleEn: 'View through North NOC acoustic observation windows',
    position: [0.2, 2.35, 8.8],
    target: [1.6, 1.05, -1.4],
  },
}

export const CAMERA_STOP_ORDER: CameraStopId[] = [
  'hallOverview',
  'podBPlume',
  'roverFollow',
  'nocGallery',
]

const RACK_LOAD_OFFSETS_KW = [-3, -1, 1, 3, -2, 2, -1, 1]

export function cellToWorldCenter(col: number, row: number): [number, number] {
  return [
    THERMAL_ORIGIN_X + (col + 0.5) * THERMAL_CELL_SIZE_M,
    THERMAL_ORIGIN_Z + (row + 0.5) * THERMAL_CELL_SIZE_M,
  ]
}

export function worldToGridCell(x: number, z: number): [number, number] {
  const col = Math.max(
    0,
    Math.min(THERMAL_GRID_COLS - 1, Math.floor((x - THERMAL_ORIGIN_X) / THERMAL_CELL_SIZE_M))
  )
  const row = Math.max(
    0,
    Math.min(THERMAL_GRID_ROWS - 1, Math.floor((z - THERMAL_ORIGIN_Z) / THERMAL_CELL_SIZE_M))
  )
  return [col, row]
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function buildCduTelemetry(
  scene: ParsedAidcScene,
  scenarioId: FaultScenarioId,
  tick: number
): CduTelemetry[] {
  return scene.cdus.map((cdu, idx) => {
    const wave = tick === 0 ? 0 : Math.sin(tick * 0.3 + idx * 1.1) * 0.12
    const pod = cdu.pod ?? (cdu.x < 0 ? 'A' : 'B')
    let pumpRpm = 3150
    let primaryFlowLpm = 640
    let secondarySupplyC = 23.4
    let secondaryReturnC = 34.8
    let capacityPct = 72
    let status: TelemetryHealthStatus = 'NOMINAL'

    if (scenarioId === 'RACK_B2_120KW_HOTSPOT' && cdu.assetCode === 'CDU-03') {
      pumpRpm = 3580
      primaryFlowLpm = 708
      secondarySupplyC = 24.1
      secondaryReturnC = 39.8
      capacityPct = 89
      status = 'WARNING'
    } else if (scenarioId === 'CDU_03_PUMP_DEGRADATION') {
      if (cdu.assetCode === 'CDU-03') {
        pumpRpm = 1420
        primaryFlowLpm = 242
        secondarySupplyC = 34.6
        secondaryReturnC = 55.2
        capacityPct = 98
        status = 'CRITICAL'
      } else if (cdu.assetCode === 'CDU-04') {
        pumpRpm = 3690
        primaryFlowLpm = 736
        secondarySupplyC = 25.4
        secondaryReturnC = 41.6
        capacityPct = 94
        status = 'WARNING'
      }
    } else if (scenarioId === 'POD_B_COOLANT_THROTTLE' && pod === 'B') {
      pumpRpm = cdu.assetCode === 'CDU-03' ? 2160 : 2230
      primaryFlowLpm = cdu.assetCode === 'CDU-03' ? 336 : 352
      secondarySupplyC = cdu.assetCode === 'CDU-03' ? 32.9 : 32.3
      secondaryReturnC = cdu.assetCode === 'CDU-03' ? 52.4 : 51.2
      capacityPct = cdu.assetCode === 'CDU-03' ? 97 : 95
      status = 'CRITICAL'
    }

    return {
      cduId: cdu.assetCode,
      pod,
      x: cdu.x,
      z: cdu.z,
      rotationY: cdu.rotationY,
      pumpRpm: Math.round(pumpRpm + wave * 18),
      primaryFlowLpm: Number((primaryFlowLpm + wave * 4).toFixed(1)),
      secondarySupplyC: Number((secondarySupplyC + wave * 0.2).toFixed(1)),
      secondaryReturnC: Number((secondaryReturnC + wave * 0.25).toFixed(1)),
      capacityPct: clamp(Math.round(capacityPct + wave), 10, 100),
      status,
    }
  })
}

function buildRackTelemetry(
  scene: ParsedAidcScene,
  scenarioId: FaultScenarioId,
  tick: number
): RackTelemetry[] {
  return scene.racks.map((rack, idx) => {
    const pod = rack.pod ?? (rack.x < 0 ? 'A' : 'B')
    const podIdx = idx % 8
    const wave = tick === 0 ? 0 : Math.sin(tick * 0.28 + idx * 0.65) * 0.14
    let itLoadKw = 105 + RACK_LOAD_OFFSETS_KW[podIdx]
    let coolantInletC = 23.6
    let flowLpm = 142
    let coolantOutletC = 35.1 + RACK_LOAD_OFFSETS_KW[podIdx] * 0.18
    let gpuJunctionC = 61.4 + RACK_LOAD_OFFSETS_KW[podIdx] * 0.35
    let status: TelemetryHealthStatus = 'NOMINAL'

    if (scenarioId === 'RACK_B2_120KW_HOTSPOT' && pod === 'B') {
      if (rack.assetCode === 'RACK-B2') {
        itLoadKw = 124.8
        coolantInletC = 24.5
        flowLpm = 58
        coolantOutletC = 58.8
        gpuJunctionC = 93.8
        status = 'CRITICAL'
      } else if (rack.assetCode === 'RACK-B1' || rack.assetCode === 'RACK-B3') {
        itLoadKw = 117.6
        coolantInletC = 24.3
        flowLpm = 116
        coolantOutletC = 43.6
        gpuJunctionC = 75.4
        status = 'WARNING'
      } else {
        itLoadKw = 108.5
        coolantOutletC = 36.4
        gpuJunctionC = 63.2
      }
    } else if (scenarioId === 'CDU_03_PUMP_DEGRADATION' && pod === 'B') {
      const isSouthRow = rack.z < 0
      if (isSouthRow) {
        const extra = rack.assetCode === 'RACK-B2' || rack.assetCode === 'RACK-B3' ? 1.8 : 0
        itLoadKw = 117.2 + extra
        coolantInletC = 34.8
        flowLpm = 68 - extra * 2
        coolantOutletC = 56.4 + extra
        gpuJunctionC = 90.8 + extra * 1.4
        status = 'CRITICAL'
      } else {
        itLoadKw = 109.4
        coolantInletC = 26.6
        flowLpm = 115
        coolantOutletC = 41.2
        gpuJunctionC = 72.8
        status = 'WARNING'
      }
    } else if (scenarioId === 'POD_B_COOLANT_THROTTLE' && pod === 'B') {
      const rowBoost = rack.z < 0 ? 1.9 : 0.6
      itLoadKw = 114.5 + rowBoost
      coolantInletC = 32.7
      flowLpm = 78 - rowBoost * 2
      coolantOutletC = 54.6 + rowBoost
      gpuJunctionC = 88.9 + rowBoost * 1.2
      status = 'CRITICAL'
    }

    return {
      rackId: rack.assetCode,
      pod,
      x: rack.x,
      z: rack.z,
      rotationY: rack.rotationY,
      itLoadKw: Number((itLoadKw + wave * 0.3).toFixed(1)),
      gpuJunctionC: Number((gpuJunctionC + wave * 0.4).toFixed(1)),
      coolantInletC: Number((coolantInletC + wave * 0.15).toFixed(1)),
      coolantOutletC: Number((coolantOutletC + wave * 0.3).toFixed(1)),
      flowLpm: Number((flowLpm + wave * 0.8).toFixed(1)),
      status,
    }
  })
}

function solve2dFiniteDifferenceGrid(
  racks: RackTelemetry[],
  cdus: CduTelemetry[]
): {
  temperaturesC: number[]
  minTempC: number
  maxTempC: number
  podAMaxTempC: number
  podBMaxTempC: number
  hotspotX: number
  hotspotZ: number
} {
  const totalCells = THERMAL_GRID_COLS * THERMAL_GRID_ROWS
  let excess = new Float64Array(totalCells)
  let nextExcess = new Float64Array(totalCells)
  const sourceTarget = new Float64Array(totalCells)
  const sourceGain = new Float64Array(totalCells)
  const coolingSink = new Float64Array(totalCells)
  const southAdvection = new Float64Array(totalCells)

  for (let row = 0; row < THERMAL_GRID_ROWS; row++) {
    for (let col = 0; col < THERMAL_GRID_COLS; col++) {
      const idx = row * THERMAL_GRID_COLS + col
      const [x, z] = cellToWorldCenter(col, row)

      let sink = 0.085
      if (x >= -2.1 && x <= 2.1) {
        sink = 0.36
      } else if (z >= 1.9) {
        sink = 0.36
      } else if (x >= 9.35) {
        sink = 0.34
      } else if (x < -2.1 && (z < -3.1 || z > 1.4)) {
        sink = 0.28
      } else if (x >= 2.6 && x <= 8.4 && z < -2.6) {
        sink = 0.032
      }
      coolingSink[idx] = sink
      southAdvection[idx] = x >= 2.2 && x <= 8.8 && z <= 0.6 ? 0.26 : 0.06

      let targetDelta = 0
      let pullGain = 0

      for (const rack of racks) {
        const rearZ = rack.z + (Math.abs(rack.rotationY) < 1 ? 0.65 : -0.65)
        const distRearSq = (x - rack.x) ** 2 + (z - rearZ) ** 2
        const nominalWarmth = (rack.itLoadKw / 105) * 8.4 * Math.exp(-distRearSq / 1.15)
        if (nominalWarmth > targetDelta) {
          targetDelta = nominalWarmth
          pullGain = Math.max(pullGain, 0.26)
        }

        const faultExcess = Math.max(0, rack.coolantOutletC - 37.5)
        if (faultExcess > 0.5) {
          const distRackSq = (x - rack.x) ** 2 + (z - rack.z) ** 2
          const coreDelta = (16.5 + faultExcess * 1.48) * Math.exp(-distRackSq / 1.18)
          if (coreDelta > targetDelta) {
            targetDelta = coreDelta
            pullGain = Math.max(pullGain, 0.52)
          }

          if (z <= rack.z + 0.2 && z >= -7.85) {
            const southSpan = clamp((rack.z - z) / 5.8, 0, 1)
            const plumeWidthSq = 1.18 + southSpan * 0.36
            const dxSq = (x - rack.x) ** 2
            const axialDecay = 1 - southSpan * 0.08
            const plumeDelta =
              (16.2 + faultExcess * 1.42) * axialDecay * Math.exp(-dxSq / plumeWidthSq)
            if (plumeDelta > targetDelta) {
              targetDelta = plumeDelta
              pullGain = Math.max(pullGain, 0.48)
            }
          }
        }
      }

      for (const cdu of cdus) {
        const cduFault = Math.max(0, cdu.secondaryReturnC - 40.5)
        if (cduFault > 0.5 && x < 9.35) {
          const distCduSq = (x - cdu.x) ** 2 + (z - cdu.z) ** 2
          const cduDelta = (11.5 + cduFault * 1.62) * Math.exp(-distCduSq / 1.05)
          if (cduDelta > targetDelta) {
            targetDelta = cduDelta
            pullGain = Math.max(pullGain, 0.42)
          }
        }
      }

      sourceTarget[idx] = targetDelta
      sourceGain[idx] = pullGain
      excess[idx] = targetDelta * 0.7
    }
  }

  const diffusionRate = 0.14
  for (let iter = 0; iter < 56; iter++) {
    for (let row = 0; row < THERMAL_GRID_ROWS; row++) {
      const northRow = Math.min(THERMAL_GRID_ROWS - 1, row + 1)
      const southRow = Math.max(0, row - 1)
      for (let col = 0; col < THERMAL_GRID_COLS; col++) {
        const westCol = Math.max(0, col - 1)
        const eastCol = Math.min(THERMAL_GRID_COLS - 1, col + 1)
        const idx = row * THERMAL_GRID_COLS + col

        const center = excess[idx]
        const north = excess[northRow * THERMAL_GRID_COLS + col]
        const south = excess[southRow * THERMAL_GRID_COLS + col]
        const west = excess[row * THERMAL_GRID_COLS + westCol]
        const east = excess[row * THERMAL_GRID_COLS + eastCol]

        const laplacian = north + south + west + east - 4 * center
        const upwindAdvect = southAdvection[idx] * (north - center)
        const sourceTerm = sourceGain[idx] * Math.max(0, sourceTarget[idx] - center)
        const sinkTerm = coolingSink[idx] * center

        nextExcess[idx] = clamp(
          center + diffusionRate * laplacian + upwindAdvect + sourceTerm - sinkTerm,
          0,
          47
        )
      }
    }
    const swap = excess
    excess = nextExcess
    nextExcess = swap
  }

  const temperaturesC = new Array<number>(totalCells)
  let minTempC = Infinity
  let maxTempC = -Infinity
  let podAMaxTempC = -Infinity
  let podBMaxTempC = -Infinity
  let hotspotX = 0
  let hotspotZ = 0

  for (let row = 0; row < THERMAL_GRID_ROWS; row++) {
    for (let col = 0; col < THERMAL_GRID_COLS; col++) {
      const idx = row * THERMAL_GRID_COLS + col
      const [x, z] = cellToWorldCenter(col, row)
      const temp = Number((COLD_AISLE_BASELINE_C + excess[idx]).toFixed(2))
      temperaturesC[idx] = temp
      if (temp < minTempC) minTempC = temp
      if (temp > maxTempC) {
        maxTempC = temp
        hotspotX = x
        hotspotZ = z
      }
      if (x < 0) {
        if (temp > podAMaxTempC) podAMaxTempC = temp
      } else {
        if (temp > podBMaxTempC) podBMaxTempC = temp
      }
    }
  }

  return {
    temperaturesC,
    minTempC,
    maxTempC,
    podAMaxTempC,
    podBMaxTempC,
    hotspotX,
    hotspotZ,
  }
}

function resolvePue(scenarioId: FaultScenarioId): number {
  switch (scenarioId) {
    case 'NOMINAL':
      return 1.09
    case 'RACK_B2_120KW_HOTSPOT':
      return 1.16
    case 'CDU_03_PUMP_DEGRADATION':
      return 1.22
    case 'POD_B_COOLANT_THROTTLE':
      return 1.26
  }
}

function buildActiveAlerts(
  scenarioId: FaultScenarioId,
  racks: RackTelemetry[],
  cdus: CduTelemetry[],
  podBMaxTempC: number
): string[] {
  if (scenarioId === 'NOMINAL') {
    return ['ALL_PODS_NOMINAL · Direct-to-chip PG25 loop delta-T 11.5C']
  }
  const alerts: string[] = []
  for (const cdu of cdus) {
    if (cdu.status !== 'NOMINAL') {
      alerts.push(
        `${cdu.cduId} ${cdu.status} · ${cdu.pumpRpm} RPM · Return ${cdu.secondaryReturnC}C`
      )
    }
  }
  for (const rack of racks) {
    if (rack.status === 'CRITICAL') {
      alerts.push(
        `${rack.rackId} CRITICAL · ${rack.itLoadKw}kW · Outlet ${rack.coolantOutletC}C · GPU ${rack.gpuJunctionC}C`
      )
    }
  }
  alerts.push(`POD-B PLUME PEAK ${podBMaxTempC.toFixed(1)}C · AMR A* Keep-Out Active`)
  return alerts.slice(0, 5)
}

export function solveAidcThermalField(
  scene: ParsedAidcScene,
  scenarioId: FaultScenarioId,
  tick = 0
): HallTelemetryFrame {
  const cdus = buildCduTelemetry(scene, scenarioId, tick)
  const racks = buildRackTelemetry(scene, scenarioId, tick)
  const gridStats = solve2dFiniteDifferenceGrid(racks, cdus)

  const totalItKw = racks.reduce((acc, r) => acc + r.itLoadKw, 0)
  const totalItLoadMw = Number((totalItKw / 1000).toFixed(3))
  const pue = resolvePue(scenarioId)
  const facilityLoadMw = Number((totalItLoadMw * pue).toFixed(3))
  const avgCduCap =
    cdus.length > 0
      ? Math.round(cdus.reduce((acc, c) => acc + c.capacityPct, 0) / cdus.length)
      : 72

  return {
    scenarioId,
    timestampIso: new Date(1798682400000 + tick * 200).toISOString(),
    tick,
    source: 'deterministic-local',
    mqttTopic: MQTT_TELEMETRY_TOPIC,
    totalItLoadMw,
    facilityLoadMw,
    pue,
    coolingCapacityPct: avgCduCap,
    activeAlerts: buildActiveAlerts(scenarioId, racks, cdus, gridStats.podBMaxTempC),
    racks,
    cdus,
    thermalGrid: {
      cols: THERMAL_GRID_COLS,
      rows: THERMAL_GRID_ROWS,
      cellSizeM: THERMAL_CELL_SIZE_M,
      originX: THERMAL_ORIGIN_X,
      originZ: THERMAL_ORIGIN_Z,
      ...gridStats,
    },
  }
}
