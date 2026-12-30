import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parsePascalAidcScene } from './pascalAidcParser'
import { solveAidcThermalField } from './thermalFieldSolver'
import { computeAstarRoverPath } from './astarPathfinder'
import type { FaultScenarioId } from './types'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SCENE_JSON_PATH = path.resolve(__dirname, '../../public/data/aidc-hall-build.json')

function loadRawHallJson(): unknown {
  return JSON.parse(fs.readFileSync(SCENE_JSON_PATH, 'utf8'))
}

describe('Pascal AIDC Scene Parser, 2D/3D Thermal Solver & Autonomous A* Pathfinder', () => {
  it('parses aidc-hall-build.json into 16 GB200 racks, 4 CDUs, 2 PDUs, 1 AMR dock, and >= 45 nodes', () => {
    const scene = parsePascalAidcScene(loadRawHallJson())

    expect(scene.nodeCount).toBeGreaterThanOrEqual(45)
    expect(scene.racks).toHaveLength(16)
    expect(scene.cdus).toHaveLength(4)
    expect(scene.pdus).toHaveLength(2)
    expect(scene.columns).toHaveLength(5)
    expect(scene.zones).toHaveLength(2)
    expect(scene.amrDock).not.toBeNull()
    expect(scene.amrDock?.assetCode).toBe('AMR-DOCK-01')
    expect(scene.amrDock?.x).toBeCloseTo(-10.2, 2)
    expect(scene.amrDock?.z).toBeCloseTo(-6.2, 2)

    const rackCodes = scene.racks.map((r) => r.assetCode).sort()
    expect(rackCodes).toContain('RACK-A1')
    expect(rackCodes).toContain('RACK-A8')
    expect(rackCodes).toContain('RACK-B2')
    expect(rackCodes).toContain('RACK-B8')

    const cduCodes = scene.cdus.map((c) => c.assetCode).sort()
    expect(cduCodes).toEqual(['CDU-01', 'CDU-02', 'CDU-03', 'CDU-04'])

    for (const rack of scene.racks) {
      expect(rack.meshes.length).toBeGreaterThanOrEqual(6)
      for (const mesh of rack.meshes) {
        expect(Number.isFinite(mesh.size[0])).toBe(true)
        expect(Number.isFinite(mesh.size[1])).toBe(true)
        expect(Number.isFinite(mesh.size[2])).toBe(true)
        expect(mesh.size[1]).toBeGreaterThan(0)
      }
    }
  })

  it('solves NOMINAL hall thermal field at 1.68MW and PUE 1.09 with both pods below 34C', () => {
    const scene = parsePascalAidcScene(loadRawHallJson())
    const frame = solveAidcThermalField(scene, 'NOMINAL', 0)

    expect(frame.thermalGrid.cols).toBe(48)
    expect(frame.thermalGrid.rows).toBe(28)
    expect(frame.thermalGrid.cellSizeM).toBe(0.5)
    expect(frame.thermalGrid.temperaturesC).toHaveLength(48 * 28)
    expect(frame.totalItLoadMw).toBeCloseTo(1.68, 2)
    expect(frame.pue).toBeCloseTo(1.09, 2)
    expect(frame.thermalGrid.podAMaxTempC).toBeLessThan(34)
    expect(frame.thermalGrid.podBMaxTempC).toBeLessThan(34)
    expect(frame.thermalGrid.minTempC).toBeGreaterThanOrEqual(20.5)
  })

  it('raises Pod B temperatures above 48C while keeping Pod A below 34C under RACK_B2_120KW_HOTSPOT and CDU_03_PUMP_DEGRADATION', () => {
    const scene = parsePascalAidcScene(loadRawHallJson())

    const rackHotspot = solveAidcThermalField(scene, 'RACK_B2_120KW_HOTSPOT', 0)
    expect(rackHotspot.thermalGrid.podBMaxTempC).toBeGreaterThan(48)
    expect(rackHotspot.thermalGrid.podAMaxTempC).toBeLessThan(34)
    const rackB2 = rackHotspot.racks.find((r) => r.rackId === 'RACK-B2')
    expect(rackB2?.status).toBe('CRITICAL')
    expect(rackB2?.coolantOutletC).toBeGreaterThan(50)

    const cduDegraded = solveAidcThermalField(scene, 'CDU_03_PUMP_DEGRADATION', 0)
    expect(cduDegraded.thermalGrid.podBMaxTempC).toBeGreaterThan(48)
    expect(cduDegraded.thermalGrid.podAMaxTempC).toBeLessThan(34)
    expect(cduDegraded.pue).toBeGreaterThan(1.15)
    const cdu03 = cduDegraded.cdus.find((c) => c.cduId === 'CDU-03')
    expect(cdu03?.status).toBe('CRITICAL')
    expect(cdu03?.pumpRpm).toBeLessThan(2000)

    const podThrottle = solveAidcThermalField(scene, 'POD_B_COOLANT_THROTTLE', 0)
    expect(podThrottle.thermalGrid.podBMaxTempC).toBeGreaterThan(48)
    expect(podThrottle.thermalGrid.podAMaxTempC).toBeLessThan(34)
    expect(podThrottle.pue).toBeGreaterThanOrEqual(1.2)
  })

  it('computes collision-free 8-directional A* paths and dynamically reroutes around Pod B thermal plumes with 1.8m-2.5m camera standoff', () => {
    const scene = parsePascalAidcScene(loadRawHallJson())
    const scenarios: FaultScenarioId[] = [
      'NOMINAL',
      'RACK_B2_120KW_HOTSPOT',
      'CDU_03_PUMP_DEGRADATION',
      'POD_B_COOLANT_THROTTLE',
    ]

    for (const scenarioId of scenarios) {
      const frame = solveAidcThermalField(scene, scenarioId, 0)
      const pathRes = computeAstarRoverPath(scene, frame, 42)

      expect(pathRes.thermalSafePath.length).toBeGreaterThan(10)
      expect(pathRes.baselineShortestPath.length).toBeGreaterThan(10)

      for (const step of pathRes.thermalSafePath) {
        const idx = step.row * pathRes.cols + step.col
        expect(pathRes.obstacleGrid[idx]).toBe(0)
      }
      for (const step of pathRes.baselineShortestPath) {
        const idx = step.row * pathRes.cols + step.col
        expect(pathRes.obstacleGrid[idx]).toBe(0)
      }

      for (let i = 1; i < pathRes.thermalSafePath.length; i++) {
        const prev = pathRes.thermalSafePath[i - 1]
        const curr = pathRes.thermalSafePath[i]
        expect(Math.abs(curr.col - prev.col)).toBeLessThanOrEqual(1)
        expect(Math.abs(curr.row - prev.row)).toBeLessThanOrEqual(1)
      }

      if (scenarioId === 'NOMINAL') {
        expect(pathRes.rerouted).toBe(false)
        expect(pathRes.maxPathTempC).toBeLessThan(34)
      } else {
        expect(pathRes.rerouted).toBe(true)
        expect(pathRes.avoidedHotCells).toBeGreaterThan(0)
        expect(pathRes.baselineMaxPathTempC).toBeGreaterThanOrEqual(42)
        expect(pathRes.maxPathTempC).toBeLessThan(42)
        expect(pathRes.targetStandOffM).toBeGreaterThanOrEqual(1.8)
        expect(pathRes.targetStandOffM).toBeLessThanOrEqual(2.5)
      }
    }
  })

  it('recomputes safe A* path dynamically across the entire 36C-52C keep-out threshold range', () => {
    const scene = parsePascalAidcScene(loadRawHallJson())
    const frame = solveAidcThermalField(scene, 'RACK_B2_120KW_HOTSPOT', 0)

    for (const thresholdC of [36, 40, 44, 48, 52]) {
      const pathRes = computeAstarRoverPath(scene, frame, thresholdC)
      expect(pathRes.maxPathTempC).toBeLessThan(thresholdC)
      expect(pathRes.rerouted).toBe(true)
      for (const step of pathRes.thermalSafePath) {
        expect(pathRes.obstacleGrid[step.row * pathRes.cols + step.col]).toBe(0)
      }
    }
  })
})
