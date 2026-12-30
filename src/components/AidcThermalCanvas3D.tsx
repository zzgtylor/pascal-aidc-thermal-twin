import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Line, OrbitControls, RoundedBox } from '@react-three/drei'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { CAMERA_STOPS, cellToWorldCenter } from '../domain/thermalFieldSolver'
import type {
  AstarRoverPathResult,
  CameraStopId,
  CduTelemetry,
  EvaluatedShapeMesh,
  HallTelemetryFrame,
  ParsedAidcScene,
  ParsedEquipmentNode,
  ParsedHallWall,
  ParsedZoneFloor,
  RackTelemetry,
  VisualStyleMode,
} from '../domain/types'

export interface AidcThermalCanvas3DProps {
  scene: ParsedAidcScene
  telemetry: HallTelemetryFrame
  pathResult: AstarRoverPathResult
  visualStyle: VisualStyleMode
  cameraStop: CameraStopId
  showVolumetricPlume: boolean
  showFloorHeatmap: boolean
}

function mapTemperatureToColor(tempC: number, out: THREE.Color): THREE.Color {
  const t = Math.max(0, Math.min(1, (tempC - 21) / 42))
  if (t < 0.22) {
    const k = t / 0.22
    out.setRGB(0.03 + k * 0.03, 0.34 + k * 0.38, 0.68 + k * 0.16)
  } else if (t < 0.46) {
    const k = (t - 0.22) / 0.24
    out.setRGB(0.06 + k * 0.84, 0.72 - k * 0.04, 0.84 - k * 0.72)
  } else if (t < 0.72) {
    const k = (t - 0.46) / 0.26
    out.setRGB(0.9 + k * 0.08, 0.68 - k * 0.38, 0.12 - k * 0.05)
  } else {
    const k = (t - 0.72) / 0.28
    out.setRGB(0.98, Math.max(0.08, 0.3 - k * 0.22), 0.07 + k * 0.14)
  }
  return out
}

function CameraRigController({
  cameraStop,
  controlsRef,
  roverWorldPosRef,
}: {
  cameraStop: CameraStopId
  controlsRef: React.RefObject<OrbitControlsImpl | null>
  roverWorldPosRef: React.RefObject<THREE.Vector3>
}) {
  const { camera } = useThree()
  const initialStop = CAMERA_STOPS[cameraStop]
  const desiredPos = useRef(new THREE.Vector3(...initialStop.position))
  const desiredTarget = useRef(new THREE.Vector3(...initialStop.target))
  const transitioning = useRef(true)

  useEffect(() => {
    const spec = CAMERA_STOPS[cameraStop]
    desiredPos.current.set(...spec.position)
    desiredTarget.current.set(...spec.target)
    transitioning.current = true
  }, [cameraStop])

  useFrame((_, delta) => {
    const alpha = 1 - Math.exp(-delta * 4.5)
    if (cameraStop === 'roverFollow') {
      const rp = roverWorldPosRef.current
      desiredPos.current.set(rp.x - 3.6, 3.15, rp.z - 3.6)
      desiredTarget.current.set(rp.x + 0.6, 0.75, rp.z + 0.4)
      camera.position.lerp(desiredPos.current, alpha)
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTarget.current, alpha)
        controlsRef.current.update()
      }
      return
    }

    if (!transitioning.current) return
    camera.position.lerp(desiredPos.current, alpha)
    if (controlsRef.current) {
      controlsRef.current.target.lerp(desiredTarget.current, alpha)
      controlsRef.current.update()
    }
    if (camera.position.distanceTo(desiredPos.current) < 0.06) {
      transitioning.current = false
    }
  })

  return null
}

function ZoneFloorSlabMesh({
  zone,
  whitebox,
}: {
  zone: ParsedZoneFloor
  whitebox: boolean
}) {
  const floorGeometry = useMemo(() => {
    const shape = new THREE.Shape()
    zone.polygon.forEach(([x, z], idx) => {
      if (idx === 0) shape.moveTo(x, -z)
      else shape.lineTo(x, -z)
    })
    shape.closePath()
    const extruded = new THREE.ExtrudeGeometry(shape, {
      depth: 0.08,
      bevelEnabled: false,
    })
    extruded.rotateX(-Math.PI / 2)
    return extruded
  }, [zone.polygon])

  return (
    <group position={[0, -0.08, 0]}>
      <mesh geometry={floorGeometry} receiveShadow>
        <meshStandardMaterial
          color={whitebox ? '#e2e8f0' : zone.isNocGallery ? '#090f1d' : '#111827'}
          roughness={whitebox ? 0.85 : 0.46}
          metalness={whitebox ? 0.04 : 0.16}
        />
      </mesh>
      {!zone.isNocGallery && (
        <gridHelper
          args={[
            24,
            40,
            whitebox ? '#cbd5e1' : '#1e293b',
            whitebox ? '#cbd5e1' : '#172033',
          ]}
          position={[0, 0.084, -1]}
          scale={[1, 1, 14 / 24]}
        />
      )}
    </group>
  )
}

function HallWallCutawayMesh({
  wall,
  whitebox,
  cameraStop,
}: {
  wall: ParsedHallWall
  whitebox: boolean
  cameraStop: CameraStopId
}) {
  const dx = wall.end[0] - wall.start[0]
  const dz = wall.end[1] - wall.start[1]
  const wallLen = Math.hypot(dx, dz)
  if (wallLen < 0.05) return null

  const midX = (wall.start[0] + wall.end[0]) / 2
  const midZ = (wall.start[1] + wall.end[1]) / 2
  const angle = -Math.atan2(dz, dx)

  const isSouthForegroundWall = midZ <= -7.9
  const isWestForegroundWall = midX <= -11.9 && midZ < 6.1
  const isNocBackWall = midZ >= 9.9
  const cutaway =
    isSouthForegroundWall ||
    isWestForegroundWall ||
    (cameraStop === 'nocGallery' && isNocBackWall)

  const wallMatColor = whitebox ? '#f1f5f9' : '#1e293b'
  const frameColor = whitebox ? '#94a3b8' : '#38bdf8'

  if (cutaway) {
    return (
      <group position={[midX, 0, midZ]} rotation={[0, angle, 0]}>
        <mesh position={[0, 0.14, 0]} receiveShadow>
          <boxGeometry args={[wallLen, 0.28, wall.thickness]} />
          <meshStandardMaterial
            color={whitebox ? '#cbd5e1' : '#1e293b'}
            roughness={0.6}
            metalness={0.2}
          />
        </mesh>
      </group>
    )
  }

  const sortedOpenings = [...wall.openings].sort((a, b) => a.alongM - b.alongM)
  const solidSpans: Array<{ x0: number; x1: number }> = []
  let cursor = 0
  for (const op of sortedOpenings) {
    const left = Math.max(0, op.alongM - op.width / 2)
    const right = Math.min(wallLen, op.alongM + op.width / 2)
    if (left > cursor + 0.03) {
      solidSpans.push({ x0: cursor, x1: left })
    }
    cursor = Math.max(cursor, right)
  }
  if (cursor < wallLen - 0.03) {
    solidSpans.push({ x0: cursor, x1: wallLen })
  }

  return (
    <group position={[midX, 0, midZ]} rotation={[0, angle, 0]}>
      {sortedOpenings.length === 0 ? (
        <mesh position={[0, wall.height / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[wallLen, wall.height, wall.thickness]} />
          <meshStandardMaterial color={wallMatColor} roughness={0.55} metalness={0.22} />
        </mesh>
      ) : (
        <>
          {solidSpans.map((span, i) => {
            const width = span.x1 - span.x0
            const lx = (span.x0 + span.x1) / 2 - wallLen / 2
            return (
              <mesh
                key={`span_${i}`}
                position={[lx, wall.height / 2, 0]}
                castShadow
                receiveShadow
              >
                <boxGeometry args={[width, wall.height, wall.thickness]} />
                <meshStandardMaterial color={wallMatColor} roughness={0.55} metalness={0.22} />
              </mesh>
            )
          })}
          {sortedOpenings.map((op) => {
            const lx = op.alongM - wallLen / 2
            const sillH = op.sillHeight
            const topBottom = op.sillHeight + op.height
            const headH = Math.max(0, wall.height - topBottom)
            return (
              <group key={op.id}>
                {sillH > 0.03 && (
                  <mesh position={[lx, sillH / 2, 0]} castShadow receiveShadow>
                    <boxGeometry args={[op.width, sillH, wall.thickness]} />
                    <meshStandardMaterial color={wallMatColor} roughness={0.55} metalness={0.22} />
                  </mesh>
                )}
                {headH > 0.03 && (
                  <mesh position={[lx, topBottom + headH / 2, 0]} castShadow receiveShadow>
                    <boxGeometry args={[op.width, headH, wall.thickness]} />
                    <meshStandardMaterial color={wallMatColor} roughness={0.55} metalness={0.22} />
                  </mesh>
                )}
                <mesh position={[lx, sillH + op.height / 2, 0]}>
                  <boxGeometry args={[op.width, op.height, 0.04]} />
                  <meshPhysicalMaterial
                    color={whitebox ? '#e2e8f0' : op.kind === 'window' ? '#38bdf8' : '#1e293b'}
                    emissive={whitebox ? '#000000' : op.kind === 'window' ? '#0284c7' : '#0f172a'}
                    emissiveIntensity={whitebox ? 0 : op.kind === 'window' ? 0.35 : 0.08}
                    transparent
                    opacity={whitebox ? 0.32 : op.kind === 'window' ? 0.28 : 0.55}
                    roughness={0.08}
                    metalness={0.15}
                  />
                </mesh>
                <mesh position={[lx, sillH + op.height, 0]}>
                  <boxGeometry args={[op.width + 0.05, 0.04, wall.thickness + 0.03]} />
                  <meshStandardMaterial color={frameColor} metalness={0.5} roughness={0.3} />
                </mesh>
              </group>
            )
          })}
        </>
      )}
    </group>
  )
}

function EquipmentShapePrimitive({
  mesh,
  whitebox,
  rackStatus,
  cduStatus,
  hotReturn,
}: {
  mesh: EvaluatedShapeMesh
  whitebox: boolean
  rackStatus?: RackTelemetry['status']
  cduStatus?: CduTelemetry['status']
  hotReturn: boolean
}) {
  const matRef = useRef<THREE.MeshStandardMaterial | null>(null)
  const isLedStrip = mesh.slotId === 'led_strip'
  const isHmi = mesh.slotId === 'hmi' || mesh.slotId === 'meter'
  const isReturnPipe = mesh.slotId === 'return_pipe' || mesh.slotId === 'warm_header'
  const isReadyRing = mesh.slotId === 'ring'

  const activeStatus = rackStatus ?? cduStatus ?? 'NOMINAL'

  useFrame(({ clock }) => {
    if (!matRef.current || whitebox) return
    if ((isLedStrip || isHmi) && activeStatus === 'CRITICAL') {
      matRef.current.emissiveIntensity = 1.35 + Math.sin(clock.getElapsedTime() * 8.5) * 0.55
    }
  })

  let resolvedColor = whitebox ? '#f1f5f9' : mesh.color
  let emissiveColor = '#000000'
  let emissiveIntensity = 0

  if (!whitebox) {
    if (isLedStrip) {
      if (activeStatus === 'CRITICAL') {
        resolvedColor = '#ef4444'
        emissiveColor = '#ef4444'
        emissiveIntensity = 1.6
      } else if (activeStatus === 'WARNING') {
        resolvedColor = '#f59e0b'
        emissiveColor = '#f59e0b'
        emissiveIntensity = 1.2
      } else {
        resolvedColor = '#22d3ee'
        emissiveColor = '#06b6d4'
        emissiveIntensity = 1.05
      }
    } else if (isHmi) {
      if (activeStatus === 'CRITICAL') {
        resolvedColor = '#fb7185'
        emissiveColor = '#e11d48'
        emissiveIntensity = 1.3
      } else if (activeStatus === 'WARNING') {
        resolvedColor = '#fbbf24'
        emissiveColor = '#d97706'
        emissiveIntensity = 0.95
      } else {
        resolvedColor = '#38bdf8'
        emissiveColor = '#0284c7'
        emissiveIntensity = 0.85
      }
    } else if (isReturnPipe && hotReturn) {
      resolvedColor = '#ef4444'
      emissiveColor = '#dc2626'
      emissiveIntensity = 0.65
    } else if (isReadyRing) {
      emissiveColor = '#22c55e'
      emissiveIntensity = 0.95
    }
  }

  const materialElement = (
    <meshStandardMaterial
      ref={matRef}
      color={resolvedColor}
      emissive={emissiveColor}
      emissiveIntensity={emissiveIntensity}
      roughness={whitebox ? 0.82 : mesh.finish === 'metal' ? 0.34 : 0.2}
      metalness={whitebox ? 0.04 : mesh.finish === 'metal' ? 0.68 : 0.15}
    />
  )

  if (mesh.primitive === 'cylinder') {
    const radius = Math.max(0.015, mesh.size[0] / 2)
    return (
      <mesh position={mesh.position} castShadow receiveShadow>
        <cylinderGeometry args={[radius, radius, mesh.size[1], 16]} />
        {materialElement}
      </mesh>
    )
  }

  if (mesh.primitive === 'roundedBox') {
    const radius = Math.min(0.04, Math.min(...mesh.size) * 0.15)
    return (
      <RoundedBox
        args={mesh.size}
        radius={radius}
        smoothness={2}
        position={mesh.position}
        castShadow
        receiveShadow
      >
        {materialElement}
      </RoundedBox>
    )
  }

  return (
    <mesh position={mesh.position} castShadow receiveShadow>
      <boxGeometry args={mesh.size} />
      {materialElement}
    </mesh>
  )
}

function ProceduralEquipmentItem({
  item,
  whitebox,
  rackTelemetry,
  cduTelemetry,
}: {
  item: ParsedEquipmentNode
  whitebox: boolean
  rackTelemetry?: RackTelemetry
  cduTelemetry?: CduTelemetry
}) {
  const hotReturn =
    (rackTelemetry ? rackTelemetry.coolantOutletC > 46 : false) ||
    (cduTelemetry ? cduTelemetry.secondaryReturnC > 46 : false)

  return (
    <group position={[item.x, item.y, item.z]} rotation={[0, item.rotationY, 0]}>
      {item.meshes.map((mesh) => (
        <EquipmentShapePrimitive
          key={mesh.key}
          mesh={mesh}
          whitebox={whitebox}
          rackStatus={rackTelemetry?.status}
          cduStatus={cduTelemetry?.status}
          hotReturn={hotReturn}
        />
      ))}
    </group>
  )
}

function CleanroomOverheadPipingAndLights({ whitebox }: { whitebox: boolean }) {
  const rowConfigs = [
    { key: 'podA_south', x0: -8.6, x1: -2.7, z: -2.15 },
    { key: 'podA_north', x0: -8.6, x1: -2.7, z: 0.55 },
    { key: 'podB_south', x0: 2.7, x1: 8.6, z: -2.15 },
    { key: 'podB_north', x0: 2.7, x1: 8.6, z: 0.55 },
  ]

  return (
    <group>
      {rowConfigs.map((row) => {
        const len = row.x1 - row.x0
        const midX = (row.x0 + row.x1) / 2
        return (
          <group key={row.key}>
            <mesh position={[midX, 2.72, row.z - 0.14]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.055, 0.055, len, 14]} />
              <meshStandardMaterial
                color={whitebox ? '#cbd5e1' : '#0284c7'}
                metalness={whitebox ? 0.05 : 0.75}
                roughness={0.25}
              />
            </mesh>
            <mesh position={[midX, 2.72, row.z + 0.14]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.055, 0.055, len, 14]} />
              <meshStandardMaterial
                color={whitebox ? '#cbd5e1' : '#ea580c'}
                metalness={whitebox ? 0.05 : 0.75}
                roughness={0.25}
              />
            </mesh>
          </group>
        )
      })}

      {[-4.2, -0.8, 2.6].map((zBar, idx) => (
        <mesh key={`led_bay_${idx}`} position={[0, 4.05, zBar]}>
          <boxGeometry args={[20.5, 0.04, 0.14]} />
          <meshStandardMaterial
            color="#f8fafc"
            emissive={whitebox ? '#000000' : '#bae6fd'}
            emissiveIntensity={whitebox ? 0 : 1.1}
          />
        </mesh>
      ))}

      {!whitebox && (
        <group position={[0, 1.15, 7.8]}>
          {[-4.5, 0, 4.5].map((nx, idx) => (
            <group key={`noc_desk_${idx}`} position={[nx, 0, 0]}>
              <mesh position={[0, -0.35, 0]}>
                <boxGeometry args={[2.2, 0.72, 0.7]} />
                <meshStandardMaterial color="#1e293b" metalness={0.4} roughness={0.5} />
              </mesh>
              <mesh position={[-0.45, 0.25, -0.15]}>
                <boxGeometry args={[0.78, 0.44, 0.04]} />
                <meshStandardMaterial
                  color="#38bdf8"
                  emissive="#0284c7"
                  emissiveIntensity={0.95}
                />
              </mesh>
              <mesh position={[0.45, 0.25, -0.15]}>
                <boxGeometry args={[0.78, 0.44, 0.04]} />
                <meshStandardMaterial
                  color="#22d3ee"
                  emissive="#0891b2"
                  emissiveIntensity={0.95}
                />
              </mesh>
            </group>
          ))}
        </group>
      )}
    </group>
  )
}

function FloorThermalHeatmapInstanced({
  telemetry,
  keepOutTempC,
}: {
  telemetry: HallTelemetryFrame
  keepOutTempC: number
}) {
  const meshRef = useRef<THREE.InstancedMesh | null>(null)
  const { cols, rows, temperaturesC } = telemetry.thermalGrid
  const totalCount = cols * rows

  useEffect(() => {
    const inst = meshRef.current
    if (!inst) return
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const idx = row * cols + col
        const [x, z] = cellToWorldCenter(col, row)
        const tempC = temperaturesC[idx]
        const isKeepOut = tempC >= keepOutTempC

        dummy.position.set(x, isKeepOut ? 0.024 : 0.012, z)
        dummy.scale.set(isKeepOut ? 0.96 : 0.88, isKeepOut ? 1.5 : 1, isKeepOut ? 0.96 : 0.88)
        dummy.updateMatrix()
        inst.setMatrixAt(idx, dummy.matrix)

        mapTemperatureToColor(tempC, color)
        if (isKeepOut) {
          color.offsetHSL(0, 0.08, 0.07)
        }
        inst.setColorAt(idx, color)
      }
    }
    inst.instanceMatrix.needsUpdate = true
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true
  }, [cols, rows, temperaturesC, keepOutTempC])

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, totalCount]}>
      <boxGeometry args={[0.48, 0.018, 0.48]} />
      <meshBasicMaterial transparent opacity={0.56} toneMapped={false} />
    </instancedMesh>
  )
}

function VolumetricThermalPlumeInstanced({
  telemetry,
  keepOutTempC,
}: {
  telemetry: HallTelemetryFrame
  keepOutTempC: number
}) {
  const meshRef = useRef<THREE.InstancedMesh | null>(null)
  const { cols, rows, temperaturesC } = telemetry.thermalGrid
  const maxInstances = cols * rows

  const activeCells = useMemo(() => {
    const list: Array<{ x: number; z: number; tempC: number; baseH: number }> = []
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const tempC = temperaturesC[row * cols + col]
        if (tempC <= 27.0) continue
        const [x, z] = cellToWorldCenter(col, row)
        const norm = Math.min(1, (tempC - 27) / 36)
        const baseH = 0.16 + Math.pow(norm, 1.25) * 3.05
        list.push({ x, z, tempC, baseH })
      }
    }
    return list
  }, [cols, rows, temperaturesC])

  useEffect(() => {
    const inst = meshRef.current
    if (!inst) return
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()
    inst.count = activeCells.length

    activeCells.forEach((cell, i) => {
      dummy.position.set(cell.x, cell.baseH / 2 + 0.04, cell.z)
      const widthScale = cell.tempC >= keepOutTempC ? 0.94 : 0.84
      dummy.scale.set(widthScale, cell.baseH, widthScale)
      dummy.updateMatrix()
      inst.setMatrixAt(i, dummy.matrix)

      mapTemperatureToColor(cell.tempC, color)
      inst.setColorAt(i, color)
    })

    inst.instanceMatrix.needsUpdate = true
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true
  }, [activeCells, keepOutTempC])

  useFrame(({ clock }) => {
    const inst = meshRef.current
    if (!inst || activeCells.length === 0) return
    const t = clock.getElapsedTime()
    const dummy = new THREE.Object3D()
    for (let i = 0; i < activeCells.length; i++) {
      const cell = activeCells[i]
      const shimmer = 1 + Math.sin(t * 2.8 + cell.x * 0.9 + cell.z * 0.9) * 0.055
      const h = cell.baseH * shimmer
      const widthScale = cell.tempC >= keepOutTempC ? 0.94 : 0.84
      dummy.position.set(cell.x, h / 2 + 0.04, cell.z)
      dummy.scale.set(widthScale, h, widthScale)
      dummy.updateMatrix()
      inst.setMatrixAt(i, dummy.matrix)
    }
    inst.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, maxInstances]}>
      <boxGeometry args={[0.46, 1, 0.46]} />
      <meshStandardMaterial
        transparent
        opacity={0.34}
        depthWrite={false}
        roughness={0.25}
        metalness={0.05}
        toneMapped={false}
      />
    </instancedMesh>
  )
}

function AstarPathOverlay3D({ pathResult }: { pathResult: AstarRoverPathResult }) {
  const baselinePoints = useMemo(
    () =>
      pathResult.baselineShortestPath.map(
        (step) => [step.x, 0.075, step.z] as [number, number, number]
      ),
    [pathResult.baselineShortestPath]
  )

  const safePoints = useMemo(
    () =>
      pathResult.thermalSafePath.map(
        (step) => [step.x, 0.11, step.z] as [number, number, number]
      ),
    [pathResult.thermalSafePath]
  )

  const sightlinePoints = useMemo(() => {
    if (!pathResult.rerouted) return null
    return [
      [pathResult.goalCell.x, 0.92, pathResult.goalCell.z] as [number, number, number],
      [pathResult.targetFocus[0], 1.25, pathResult.targetFocus[1]] as [number, number, number],
    ]
  }, [pathResult.rerouted, pathResult.goalCell, pathResult.targetFocus])

  const safeColor = pathResult.rerouted ? '#10b981' : '#22d3ee'

  return (
    <group>
      {baselinePoints.length >= 2 && (
        <Line
          points={baselinePoints}
          color={pathResult.rerouted ? '#fb7185' : '#38bdf8'}
          lineWidth={2}
          dashed
          dashSize={0.34}
          gapSize={0.22}
          transparent
          opacity={pathResult.rerouted ? 0.88 : 0.4}
        />
      )}

      {safePoints.length >= 2 && (
        <Line points={safePoints} color={safeColor} lineWidth={4.2} />
      )}

      {pathResult.thermalSafePath
        .filter((_, idx) => idx % 3 === 0 || idx === pathResult.thermalSafePath.length - 1)
        .map((step, idx) => (
          <mesh
            key={`wp_${idx}`}
            position={[step.x, 0.09, step.z]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <ringGeometry args={[0.07, 0.13, 16]} />
            <meshBasicMaterial color={safeColor} side={THREE.DoubleSide} />
          </mesh>
        ))}

      <group position={[pathResult.goalCell.x, 0.095, pathResult.goalCell.z]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.38, 0.5, 32]} />
          <meshBasicMaterial
            color={pathResult.rerouted ? '#f59e0b' : '#22d3ee'}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.34, 24]} />
          <meshBasicMaterial
            color={pathResult.rerouted ? '#f59e0b' : '#22d3ee'}
            transparent
            opacity={0.22}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>

      {sightlinePoints && (
        <Line
          points={sightlinePoints}
          color="#fbbf24"
          lineWidth={1.8}
          dashed
          dashSize={0.22}
          gapSize={0.14}
        />
      )}
    </group>
  )
}

function AutonomousThermalRover3D({
  pathResult,
  roverWorldPosRef,
}: {
  pathResult: AstarRoverPathResult
  roverWorldPosRef: React.RefObject<THREE.Vector3>
}) {
  const chassisRef = useRef<THREE.Group | null>(null)
  const lidarRef = useRef<THREE.Mesh | null>(null)
  const turretRef = useRef<THREE.Group | null>(null)
  const progressRef = useRef(0)

  const cumulativeLengths = useMemo(() => {
    const pts = pathResult.thermalSafePath
    const dists = [0]
    for (let i = 1; i < pts.length; i++) {
      dists.push(
        dists[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z)
      )
    }
    return dists
  }, [pathResult.thermalSafePath])

  useFrame(({ clock }, delta) => {
    const pts = pathResult.thermalSafePath
    if (!chassisRef.current || pts.length === 0) return

    const totalLen = cumulativeLengths[cumulativeLengths.length - 1] ?? 0
    const dwellEquivalentM = 3.8
    const cycleSpan = Math.max(1, totalLen + dwellEquivalentM)
    progressRef.current = (progressRef.current + delta * 2.35) % cycleSpan

    const distAlong = Math.min(totalLen, progressRef.current)
    let segIdx = 0
    while (
      segIdx < cumulativeLengths.length - 2 &&
      cumulativeLengths[segIdx + 1] < distAlong
    ) {
      segIdx++
    }

    const p0 = pts[segIdx]
    const p1 = pts[Math.min(pts.length - 1, segIdx + 1)]
    const segLen = Math.max(
      0.001,
      (cumulativeLengths[segIdx + 1] ?? 0) - cumulativeLengths[segIdx]
    )
    const localT = Math.max(0, Math.min(1, (distAlong - cumulativeLengths[segIdx]) / segLen))

    const rx = p0.x + (p1.x - p0.x) * localT
    const rz = p0.z + (p1.z - p0.z) * localT
    chassisRef.current.position.set(rx, 0.04, rz)
    roverWorldPosRef.current.set(rx, 0.04, rz)

    const moveDx = p1.x - p0.x
    const moveDz = p1.z - p0.z
    if (Math.hypot(moveDx, moveDz) > 0.01) {
      const targetYaw = Math.atan2(moveDx, moveDz)
      chassisRef.current.rotation.y = targetYaw
    }

    if (lidarRef.current) {
      lidarRef.current.rotation.y = clock.getElapsedTime() * 9.0
    }

    if (turretRef.current && chassisRef.current) {
      const toFocusX = pathResult.targetFocus[0] - rx
      const toFocusZ = pathResult.targetFocus[1] - rz
      const worldAimYaw = Math.atan2(toFocusX, toFocusZ)
      const sweep = Math.sin(clock.getElapsedTime() * 3.1) * 0.18
      turretRef.current.rotation.y = worldAimYaw - chassisRef.current.rotation.y + sweep
    }
  })

  const coneColor = pathResult.rerouted ? '#f59e0b' : '#22d3ee'

  return (
    <group ref={chassisRef} position={[pathResult.start[0], 0.04, pathResult.start[1]]}>
      <RoundedBox args={[0.56, 0.22, 0.76]} radius={0.04} position={[0, 0.22, 0]} castShadow>
        <meshStandardMaterial color="#eab308" metalness={0.35} roughness={0.42} />
      </RoundedBox>
      <mesh position={[0, 0.16, 0]} castShadow>
        <boxGeometry args={[0.6, 0.1, 0.82]} />
        <meshStandardMaterial color="#0f172a" metalness={0.55} roughness={0.45} />
      </mesh>

      {[
        [-0.31, 0.13, 0.25],
        [0.31, 0.13, 0.25],
        [-0.31, 0.13, -0.25],
        [0.31, 0.13, -0.25],
      ].map(([wx, wy, wz], idx) => (
        <mesh
          key={`wheel_${idx}`}
          position={[wx, wy, wz]}
          rotation={[0, 0, Math.PI / 2]}
          castShadow
        >
          <cylinderGeometry args={[0.13, 0.13, 0.11, 16]} />
          <meshStandardMaterial color="#1e293b" roughness={0.75} metalness={0.2} />
        </mesh>
      ))}

      <mesh ref={lidarRef} position={[0, 0.39, 0.22]} castShadow>
        <cylinderGeometry args={[0.085, 0.085, 0.11, 16]} />
        <meshStandardMaterial
          color="#38bdf8"
          emissive="#0284c7"
          emissiveIntensity={0.85}
          metalness={0.6}
          roughness={0.25}
        />
      </mesh>

      <mesh position={[0, 0.56, -0.06]} castShadow>
        <cylinderGeometry args={[0.04, 0.05, 0.48, 12]} />
        <meshStandardMaterial color="#334155" metalness={0.65} roughness={0.35} />
      </mesh>

      <group ref={turretRef} position={[0, 0.84, -0.06]}>
        <RoundedBox args={[0.26, 0.14, 0.2]} radius={0.025} castShadow>
          <meshStandardMaterial color="#cbd5e1" metalness={0.45} roughness={0.3} />
        </RoundedBox>
        <mesh position={[-0.06, 0, 0.11]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.032, 0.032, 0.04, 12]} />
          <meshStandardMaterial
            color={coneColor}
            emissive={coneColor}
            emissiveIntensity={1.2}
          />
        </mesh>
        <mesh position={[0.06, 0, 0.11]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.032, 0.032, 0.04, 12]} />
          <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={1.1} />
        </mesh>

        <mesh position={[0, -0.08, 1.48]} rotation={[-Math.PI / 2, 0, 0]}>
          <coneGeometry args={[0.58, 2.75, 24, 1, true]} />
          <meshBasicMaterial
            color={coneColor}
            transparent
            opacity={0.2}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      </group>
    </group>
  )
}

export function AidcThermalCanvas3D({
  scene,
  telemetry,
  pathResult,
  visualStyle,
  cameraStop,
  showVolumetricPlume,
  showFloorHeatmap,
}: AidcThermalCanvas3DProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null)
  const roverWorldPosRef = useRef<THREE.Vector3>(
    new THREE.Vector3(pathResult.start[0], 0.04, pathResult.start[1])
  )
  const whitebox = visualStyle === 'whitebox'

  const rackMap = useMemo(() => {
    const map = new Map<string, RackTelemetry>()
    for (const r of telemetry.racks) map.set(r.rackId, r)
    return map
  }, [telemetry.racks])

  const cduMap = useMemo(() => {
    const map = new Map<string, CduTelemetry>()
    for (const c of telemetry.cdus) map.set(c.cduId, c)
    return map
  }, [telemetry.cdus])

  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ position: [-13.8, 8.2, -11.2], fov: 44, near: 0.1, far: 120 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
    >
      <color attach="background" args={[whitebox ? '#0f172a' : '#030712']} />
      <fog attach="fog" args={[whitebox ? '#0f172a' : '#030712', 26, 58]} />

      <ambientLight intensity={whitebox ? 0.95 : 0.68} />
      <hemisphereLight
        args={[whitebox ? '#f8fafc' : '#bae6fd', '#0f172a', whitebox ? 0.65 : 0.55]}
      />
      <directionalLight
        position={[-12, 18, -10]}
        intensity={whitebox ? 1.25 : 1.45}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-near={1}
        shadow-camera-far={48}
        shadow-camera-left={-16}
        shadow-camera-right={16}
        shadow-camera-top={14}
        shadow-camera-bottom={-14}
      />
      <pointLight
        position={[telemetry.thermalGrid.hotspotX, 2.4, telemetry.thermalGrid.hotspotZ]}
        color={telemetry.scenarioId === 'NOMINAL' ? '#38bdf8' : '#f97316'}
        intensity={telemetry.scenarioId === 'NOMINAL' ? 1.2 : 4.2}
        distance={10}
      />

      <CameraRigController
        cameraStop={cameraStop}
        controlsRef={controlsRef}
        roverWorldPosRef={roverWorldPosRef}
      />
      <OrbitControls
        ref={controlsRef}
        makeDefault
        maxPolarAngle={Math.PI * 0.485}
        minDistance={2.5}
        maxDistance={34}
        enableDamping
        dampingFactor={0.07}
      />

      {scene.zones.map((zone) => (
        <ZoneFloorSlabMesh key={zone.id} zone={zone} whitebox={whitebox} />
      ))}

      {scene.walls.map((wall) => (
        <HallWallCutawayMesh
          key={wall.id}
          wall={wall}
          whitebox={whitebox}
          cameraStop={cameraStop}
        />
      ))}

      {scene.columns.map((column) => (
        <mesh
          key={column.id}
          position={[column.x, column.height / 2, column.z]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[column.width, column.height, column.depth]} />
          <meshStandardMaterial
            color={whitebox ? '#e2e8f0' : '#334155'}
            metalness={whitebox ? 0.05 : 0.6}
            roughness={0.4}
          />
        </mesh>
      ))}

      {scene.equipment.map((item) => (
        <ProceduralEquipmentItem
          key={item.id}
          item={item}
          whitebox={whitebox}
          rackTelemetry={rackMap.get(item.assetCode)}
          cduTelemetry={cduMap.get(item.assetCode)}
        />
      ))}

      <CleanroomOverheadPipingAndLights whitebox={whitebox} />

      {showFloorHeatmap && (
        <FloorThermalHeatmapInstanced
          telemetry={telemetry}
          keepOutTempC={pathResult.keepOutTempC}
        />
      )}

      {showVolumetricPlume && (
        <VolumetricThermalPlumeInstanced
          telemetry={telemetry}
          keepOutTempC={pathResult.keepOutTempC}
        />
      )}

      <AstarPathOverlay3D pathResult={pathResult} />
      <AutonomousThermalRover3D
        pathResult={pathResult}
        roverWorldPosRef={roverWorldPosRef}
      />
    </Canvas>
  )
}
