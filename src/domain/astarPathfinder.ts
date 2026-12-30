import {
  THERMAL_CELL_SIZE_M,
  THERMAL_GRID_COLS,
  THERMAL_GRID_ROWS,
  THERMAL_ORIGIN_X,
  THERMAL_ORIGIN_Z,
  cellToWorldCenter,
  worldToGridCell,
} from './thermalFieldSolver'
import type {
  AstarRoverPathResult,
  FaultScenarioId,
  GridCellCoord,
  HallTelemetryFrame,
  ParsedAidcScene,
} from './types'

const ROVER_CLEARANCE_RADIUS_M = 0.36
const SQRT2 = Math.SQRT2

const NEIGHBOR_DELTAS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, SQRT2],
  [1, -1, SQRT2],
  [-1, 1, SQRT2],
  [-1, -1, SQRT2],
]

export function buildObstacleGrid(scene: ParsedAidcScene): {
  obstacleGrid: number[]
  assetCellOwner: string[]
} {
  const total = THERMAL_GRID_COLS * THERMAL_GRID_ROWS
  const obstacleGrid = new Array<number>(total).fill(0)
  const assetCellOwner = new Array<string>(total).fill('')

  for (let row = 0; row < THERMAL_GRID_ROWS; row++) {
    for (let col = 0; col < THERMAL_GRID_COLS; col++) {
      if (
        col === 0 ||
        col === THERMAL_GRID_COLS - 1 ||
        row === 0 ||
        row === THERMAL_GRID_ROWS - 1
      ) {
        obstacleGrid[row * THERMAL_GRID_COLS + col] = 1
        assetCellOwner[row * THERMAL_GRID_COLS + col] = 'WALL'
        continue
      }

      const [x, z] = cellToWorldCenter(col, row)

      for (const column of scene.columns) {
        const halfX = column.width / 2 + ROVER_CLEARANCE_RADIUS_M
        const halfZ = column.depth / 2 + ROVER_CLEARANCE_RADIUS_M
        if (Math.abs(x - column.x) <= halfX && Math.abs(z - column.z) <= halfZ) {
          obstacleGrid[row * THERMAL_GRID_COLS + col] = 1
          assetCellOwner[row * THERMAL_GRID_COLS + col] = column.id
          break
        }
      }
      if (obstacleGrid[row * THERMAL_GRID_COLS + col] === 1) continue

      for (const item of scene.equipment) {
        if (item.kind === 'amrDock') continue
        const halfX = item.footprintX / 2 + ROVER_CLEARANCE_RADIUS_M
        const halfZ = item.footprintZ / 2 + ROVER_CLEARANCE_RADIUS_M
        if (Math.abs(x - item.x) <= halfX && Math.abs(z - item.z) <= halfZ) {
          obstacleGrid[row * THERMAL_GRID_COLS + col] = 1
          assetCellOwner[row * THERMAL_GRID_COLS + col] = item.assetCode
          break
        }
      }
    }
  }

  if (scene.amrDock) {
    const [dockCol, dockRow] = worldToGridCell(scene.amrDock.x, scene.amrDock.z)
    obstacleGrid[dockRow * THERMAL_GRID_COLS + dockCol] = 0
    assetCellOwner[dockRow * THERMAL_GRID_COLS + dockCol] = ''
  }

  return { obstacleGrid, assetCellOwner }
}

function hasLineOfSightToAsset(
  fromX: number,
  fromZ: number,
  targetX: number,
  targetZ: number,
  targetAssetId: string,
  obstacleGrid: number[],
  assetCellOwner: string[]
): boolean {
  const dist = Math.hypot(targetX - fromX, targetZ - fromZ)
  const steps = Math.max(4, Math.ceil(dist / 0.2))
  for (let i = 1; i < steps; i++) {
    const t = i / steps
    const sx = fromX + (targetX - fromX) * t
    const sz = fromZ + (targetZ - fromZ) * t
    const [c, r] = worldToGridCell(sx, sz)
    const idx = r * THERMAL_GRID_COLS + c
    if (obstacleGrid[idx] === 1) {
      const owner = assetCellOwner[idx]
      if (owner !== targetAssetId && t < 0.88) {
        return false
      }
    }
  }
  return true
}

function resolveInspectionFocus(
  scene: ParsedAidcScene,
  scenarioId: FaultScenarioId
): { id: string; x: number; z: number } {
  if (scenarioId === 'NOMINAL') {
    return { id: 'PATROL-EAST', x: 9.75, z: -4.25 }
  }
  if (scenarioId === 'RACK_B2_120KW_HOTSPOT') {
    const rackB2 = scene.racks.find((r) => r.assetCode === 'RACK-B2')
    return { id: 'RACK-B2', x: rackB2?.x ?? 4.1, z: rackB2?.z ?? -2.4 }
  }
  if (scenarioId === 'CDU_03_PUMP_DEGRADATION') {
    const cdu03 = scene.cdus.find((c) => c.assetCode === 'CDU-03')
    return { id: 'CDU-03', x: cdu03?.x ?? 8.6, z: cdu03?.z ?? -2.4 }
  }
  const cdu03 = scene.cdus.find((c) => c.assetCode === 'CDU-03')
  return { id: 'CDU-03', x: cdu03?.x ?? 8.6, z: cdu03?.z ?? -2.4 }
}

function selectOptimalStandoffGoal(
  focus: { id: string; x: number; z: number },
  scenarioId: FaultScenarioId,
  temperaturesC: number[],
  keepOutTempC: number,
  obstacleGrid: number[],
  assetCellOwner: string[]
): { goalCell: GridCellCoord; standOffM: number } {
  if (scenarioId === 'NOMINAL') {
    const [col, row] = worldToGridCell(focus.x, focus.z)
    const [x, z] = cellToWorldCenter(col, row)
    return {
      goalCell: {
        col,
        row,
        x,
        z,
        tempC: temperaturesC[row * THERMAL_GRID_COLS + col],
      },
      standOffM: 0,
    }
  }

  const hotCells: Array<[number, number]> = []
  for (let row = 0; row < THERMAL_GRID_ROWS; row++) {
    for (let col = 0; col < THERMAL_GRID_COLS; col++) {
      if (temperaturesC[row * THERMAL_GRID_COLS + col] >= keepOutTempC) {
        hotCells.push(cellToWorldCenter(col, row))
      }
    }
  }

  let bestCell: GridCellCoord | null = null
  let bestStandOffM = 2.1
  let bestScore = -Infinity

  for (let row = 1; row < THERMAL_GRID_ROWS - 1; row++) {
    for (let col = 1; col < THERMAL_GRID_COLS - 1; col++) {
      const idx = row * THERMAL_GRID_COLS + col
      if (obstacleGrid[idx] === 1) continue
      const tempC = temperaturesC[idx]
      if (tempC >= keepOutTempC - 1.0) continue

      const [x, z] = cellToWorldCenter(col, row)
      if (x < focus.x + 0.75 || z > -3.2) continue

      let nearestPlumeM = Math.hypot(x - focus.x, z - focus.z)
      if (hotCells.length > 0) {
        nearestPlumeM = Infinity
        for (const [hx, hz] of hotCells) {
          const d = Math.hypot(x - hx, z - hz)
          if (d < nearestPlumeM) nearestPlumeM = d
        }
      }

      if (nearestPlumeM < 1.8 || nearestPlumeM > 2.5) continue

      const los = hasLineOfSightToAsset(
        x,
        z,
        focus.x,
        focus.z,
        focus.id,
        obstacleGrid,
        assetCellOwner
      )
      if (!los) continue

      const distToFocus = Math.hypot(x - focus.x, z - focus.z)
      const bandCenterScore = -Math.abs(nearestPlumeM - 2.15) * 4.5
      const focusProximityScore = -distToFocus * 0.9
      const coolBonus = (keepOutTempC - tempC) * 0.12
      const score = bandCenterScore + focusProximityScore + coolBonus

      if (score > bestScore) {
        bestScore = score
        bestStandOffM = Number(nearestPlumeM.toFixed(2))
        bestCell = { col, row, x, z, tempC }
      }
    }
  }

  if (bestCell) {
    return { goalCell: bestCell, standOffM: bestStandOffM }
  }

  for (let row = 1; row < THERMAL_GRID_ROWS - 1; row++) {
    for (let col = 1; col < THERMAL_GRID_COLS - 1; col++) {
      const idx = row * THERMAL_GRID_COLS + col
      if (obstacleGrid[idx] === 1) continue
      const tempC = temperaturesC[idx]
      if (tempC >= keepOutTempC - 0.5) continue
      const [x, z] = cellToWorldCenter(col, row)
      if (x < 6.0 || z > -2.5) continue

      let nearestPlumeM = Math.hypot(x - focus.x, z - focus.z)
      if (hotCells.length > 0) {
        nearestPlumeM = Infinity
        for (const [hx, hz] of hotCells) {
          const d = Math.hypot(x - hx, z - hz)
          if (d < nearestPlumeM) nearestPlumeM = d
        }
      }
      if (nearestPlumeM >= 1.8 && nearestPlumeM <= 2.5) {
        const score = -Math.hypot(x - focus.x, z - focus.z)
        if (score > bestScore) {
          bestScore = score
          bestStandOffM = Number(nearestPlumeM.toFixed(2))
          bestCell = { col, row, x, z, tempC }
        }
      }
    }
  }

  if (bestCell) {
    return { goalCell: bestCell, standOffM: bestStandOffM }
  }

  const [fallbackCol, fallbackRow] = worldToGridCell(10.25, -2.25)
  const [fx, fz] = cellToWorldCenter(fallbackCol, fallbackRow)
  return {
    goalCell: {
      col: fallbackCol,
      row: fallbackRow,
      x: fx,
      z: fz,
      tempC: temperaturesC[fallbackRow * THERMAL_GRID_COLS + fallbackCol],
    },
    standOffM: 2.1,
  }
}

function octileHeuristic(colA: number, rowA: number, colB: number, rowB: number): number {
  const dx = Math.abs(colA - colB)
  const dy = Math.abs(rowA - rowB)
  return dx + dy + (SQRT2 - 2) * Math.min(dx, dy)
}

function runEightDirAstar(
  startCol: number,
  startRow: number,
  goalCol: number,
  goalRow: number,
  obstacleGrid: number[],
  temperaturesC: number[],
  keepOutTempC: number,
  mode: 'baseline' | 'thermal-strict' | 'thermal-penalized'
): GridCellCoord[] {
  const total = THERMAL_GRID_COLS * THERMAL_GRID_ROWS
  const gScore = new Float64Array(total).fill(Infinity)
  const fScore = new Float64Array(total).fill(Infinity)
  const parent = new Int32Array(total).fill(-1)
  const closed = new Uint8Array(total)

  const startIdx = startRow * THERMAL_GRID_COLS + startCol
  const goalIdx = goalRow * THERMAL_GRID_COLS + goalCol

  gScore[startIdx] = 0
  fScore[startIdx] = octileHeuristic(startCol, startRow, goalCol, goalRow)
  const openSet: number[] = [startIdx]

  while (openSet.length > 0) {
    let bestPos = 0
    let bestIdx = openSet[0]
    let bestF = fScore[bestIdx]
    for (let i = 1; i < openSet.length; i++) {
      const candidate = openSet[i]
      if (fScore[candidate] < bestF) {
        bestF = fScore[candidate]
        bestIdx = candidate
        bestPos = i
      }
    }

    openSet.splice(bestPos, 1)
    if (bestIdx === goalIdx) {
      const pathIndices: number[] = []
      let curr = goalIdx
      while (curr !== -1) {
        pathIndices.push(curr)
        curr = parent[curr]
      }
      pathIndices.reverse()
      return pathIndices.map((idx) => {
        const col = idx % THERMAL_GRID_COLS
        const row = Math.floor(idx / THERMAL_GRID_COLS)
        const [x, z] = cellToWorldCenter(col, row)
        return {
          col,
          row,
          x,
          z,
          tempC: temperaturesC[idx],
        }
      })
    }

    closed[bestIdx] = 1
    const currCol = bestIdx % THERMAL_GRID_COLS
    const currRow = Math.floor(bestIdx / THERMAL_GRID_COLS)

    for (const [dc, dr, stepLen] of NEIGHBOR_DELTAS) {
      const nc = currCol + dc
      const nr = currRow + dr
      if (nc < 0 || nc >= THERMAL_GRID_COLS || nr < 0 || nr >= THERMAL_GRID_ROWS) {
        continue
      }
      const nIdx = nr * THERMAL_GRID_COLS + nc
      if (closed[nIdx] === 1 || obstacleGrid[nIdx] === 1) {
        continue
      }

      if (dc !== 0 && dr !== 0) {
        const sideA = currRow * THERMAL_GRID_COLS + nc
        const sideB = nr * THERMAL_GRID_COLS + currCol
        if (obstacleGrid[sideA] === 1 || obstacleGrid[sideB] === 1) {
          continue
        }
        if (
          mode === 'thermal-strict' &&
          (temperaturesC[sideA] >= keepOutTempC || temperaturesC[sideB] >= keepOutTempC)
        ) {
          continue
        }
      }

      const cellTemp = temperaturesC[nIdx]
      if (mode === 'thermal-strict' && cellTemp >= keepOutTempC && nIdx !== startIdx) {
        continue
      }

      let stepCost = stepLen
      if (mode === 'thermal-strict') {
        const warmRatio = Math.max(0, cellTemp - 26) / Math.max(4, keepOutTempC - 26)
        stepCost += stepLen * warmRatio * warmRatio * 1.35
      } else if (mode === 'thermal-penalized') {
        const hazardPenalty = cellTemp >= keepOutTempC ? 45 + (cellTemp - keepOutTempC) * 4 : 0
        stepCost += hazardPenalty + Math.max(0, cellTemp - 26) * 0.08
      }

      const tentativeG = gScore[bestIdx] + stepCost
      if (tentativeG < gScore[nIdx]) {
        parent[nIdx] = bestIdx
        gScore[nIdx] = tentativeG
        fScore[nIdx] = tentativeG + octileHeuristic(nc, nr, goalCol, goalRow)
        if (!openSet.includes(nIdx)) {
          openSet.push(nIdx)
        }
      }
    }
  }

  return []
}

function measurePathDistanceM(path: GridCellCoord[]): number {
  let dist = 0
  for (let i = 1; i < path.length; i++) {
    dist += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z)
  }
  return Number(dist.toFixed(2))
}

export function computeAstarRoverPath(
  scene: ParsedAidcScene,
  frame: HallTelemetryFrame,
  keepOutTempC = 42
): AstarRoverPathResult {
  const dockX = scene.amrDock?.x ?? -10.2
  const dockZ = scene.amrDock?.z ?? -6.2
  const [startCol, startRow] = worldToGridCell(dockX, dockZ)
  const { obstacleGrid, assetCellOwner } = buildObstacleGrid(scene)
  const { temperaturesC } = frame.thermalGrid

  const focus = resolveInspectionFocus(scene, frame.scenarioId)
  const { goalCell, standOffM } = selectOptimalStandoffGoal(
    focus,
    frame.scenarioId,
    temperaturesC,
    keepOutTempC,
    obstacleGrid,
    assetCellOwner
  )

  const baselineShortestPath = runEightDirAstar(
    startCol,
    startRow,
    goalCell.col,
    goalCell.row,
    obstacleGrid,
    temperaturesC,
    keepOutTempC,
    'baseline'
  )

  let thermalSafePath: GridCellCoord[]
  if (frame.scenarioId === 'NOMINAL' && baselineShortestPath.every((c) => c.tempC < keepOutTempC)) {
    thermalSafePath = baselineShortestPath
  } else {
    thermalSafePath = runEightDirAstar(
      startCol,
      startRow,
      goalCell.col,
      goalCell.row,
      obstacleGrid,
      temperaturesC,
      keepOutTempC,
      'thermal-strict'
    )
    if (thermalSafePath.length === 0) {
      thermalSafePath = runEightDirAstar(
        startCol,
        startRow,
        goalCell.col,
        goalCell.row,
        obstacleGrid,
        temperaturesC,
        keepOutTempC,
        'thermal-penalized'
      )
    }
  }

  const baselineHotCount = baselineShortestPath.filter((c) => c.tempC >= keepOutTempC).length
  const safeHotCount = thermalSafePath.filter((c) => c.tempC >= keepOutTempC).length
  const avoidedHotCells = Math.max(0, baselineHotCount - safeHotCount)

  const maxPathTempC = Number(
    thermalSafePath.reduce((m, c) => Math.max(m, c.tempC), 21).toFixed(2)
  )
  const baselineMaxPathTempC = Number(
    baselineShortestPath.reduce((m, c) => Math.max(m, c.tempC), 21).toFixed(2)
  )

  const pathsDiffer =
    thermalSafePath.length !== baselineShortestPath.length ||
    thermalSafePath.some(
      (step, i) =>
        step.col !== baselineShortestPath[i]?.col || step.row !== baselineShortestPath[i]?.row
    )

  const rerouted = pathsDiffer && (avoidedHotCells > 0 || baselineMaxPathTempC >= keepOutTempC)

  return {
    start: [dockX, dockZ],
    targetFocus: [focus.x, focus.z],
    targetFocusId: focus.id,
    goalCell,
    baselineShortestPath,
    thermalSafePath,
    obstacleGrid,
    cols: THERMAL_GRID_COLS,
    rows: THERMAL_GRID_ROWS,
    cellSizeM: THERMAL_CELL_SIZE_M,
    originX: THERMAL_ORIGIN_X,
    originZ: THERMAL_ORIGIN_Z,
    keepOutTempC,
    distanceM: measurePathDistanceM(thermalSafePath),
    baselineDistanceM: measurePathDistanceM(baselineShortestPath),
    rerouted,
    avoidedHotCells,
    maxPathTempC,
    baselineMaxPathTempC,
    targetStandOffM: standOffM,
  }
}
