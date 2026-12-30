import type {
  AidcPodId,
  EquipmentKind,
  EvaluatedShapeMesh,
  ParsedAidcScene,
  ParsedEquipmentNode,
  ParsedHallWall,
  ParsedSteelColumn,
  ParsedWallOpening,
  ParsedZoneFloor,
} from './types'

type ExprValue = number | string | { op: string; args: ExprValue[] }

function evaluateParametricExpr(expr: ExprValue, env: Record<string, number>): number {
  if (typeof expr === 'number') return expr
  if (typeof expr === 'string') return env[expr] ?? 0
  const values = (expr.args ?? []).map((item) => evaluateParametricExpr(item, env))
  switch (expr.op) {
    case 'add':
      return values.reduce((sum, v) => sum + v, 0)
    case 'sub':
      return values.length === 1 ? -values[0] : (values[0] ?? 0) - (values[1] ?? 0)
    case 'mul':
      return values.reduce((prod, v) => prod * v, 1)
    case 'div':
      return values[1] ? (values[0] ?? 0) / values[1] : 0
    case 'mod':
      return values[1] ? (((values[0] ?? 0) % values[1]) + values[1]) % values[1] : 0
    case 'floor':
      return Math.floor(values[0] ?? 0)
    case 'min':
      return Math.min(...values)
    case 'max':
      return Math.max(...values)
    default:
      return 0
  }
}

function evaluateRecipeMeshes(
  recipe: Record<string, unknown>,
  overrideParams: Record<string, number>
): EvaluatedShapeMesh[] {
  const rawParams = Array.isArray(recipe.parameters) ? recipe.parameters : []
  const baseEnv: Record<string, number> = {}
  for (const param of rawParams) {
    if (param && typeof param === 'object' && 'id' in param && 'default' in param) {
      const id = String((param as { id: unknown }).id)
      const fallback = Number((param as { default: unknown }).default)
      baseEnv[id] = overrideParams[id] ?? fallback
    }
  }

  const slotLookup = new Map<string, { color: string; finish?: string }>()
  const rawSlots = Array.isArray(recipe.slots) ? recipe.slots : []
  for (const slot of rawSlots) {
    if (slot && typeof slot === 'object' && 'id' in slot) {
      const typedSlot = slot as { id: string; color?: string; finish?: string }
      slotLookup.set(typedSlot.id, {
        color: typedSlot.color ?? '#64748b',
        finish: typedSlot.finish,
      })
    }
  }

  const meshes: EvaluatedShapeMesh[] = []
  const rawParts = Array.isArray(recipe.parts) ? recipe.parts : []
  for (const part of rawParts) {
    if (!part || typeof part !== 'object') continue
    const typedPart = part as {
      id: string
      count?: ExprValue
      shapes?: Array<Record<string, unknown>>
    }
    const repeatCount = Math.max(
      0,
      Math.min(64, Math.round(evaluateParametricExpr(typedPart.count ?? 1, baseEnv)))
    )
    const shapes = Array.isArray(typedPart.shapes) ? typedPart.shapes : []
    for (let index = 0; index < repeatCount; index++) {
      const env = { ...baseEnv, index }
      for (const shape of shapes) {
        const rawPrimitive = String(shape.primitive ?? 'box')
        const primitive: EvaluatedShapeMesh['primitive'] =
          rawPrimitive === 'roundedBox' ||
          rawPrimitive === 'cylinder' ||
          rawPrimitive === 'ellipsoid'
            ? rawPrimitive
            : 'box'
        const slotId = String(shape.slot ?? '')
        const slotMeta = slotLookup.get(slotId) ?? { color: '#64748b' }
        const sizeExprs = Array.isArray(shape.size) ? (shape.size as ExprValue[]) : [1, 1, 1]
        const posExprs = Array.isArray(shape.position) ? (shape.position as ExprValue[]) : [0, 0, 0]

        meshes.push({
          key: `${typedPart.id}_${index}_${String(shape.id ?? 'shape')}`,
          primitive,
          slotId,
          color: slotMeta.color,
          finish: slotMeta.finish,
          size: [
            evaluateParametricExpr(sizeExprs[0] ?? 1, env),
            evaluateParametricExpr(sizeExprs[1] ?? 1, env),
            evaluateParametricExpr(sizeExprs[2] ?? 1, env),
          ],
          position: [
            evaluateParametricExpr(posExprs[0] ?? 0, env),
            evaluateParametricExpr(posExprs[1] ?? 0, env),
            evaluateParametricExpr(posExprs[2] ?? 0, env),
          ],
        })
      }
    }
  }

  return meshes
}

function classifyEquipment(name: string): {
  assetCode: string
  kind: EquipmentKind
  pod?: AidcPodId
} {
  const assetCode = name.split('·')[0].trim()
  if (assetCode.startsWith('RACK-')) {
    const pod: AidcPodId = assetCode.startsWith('RACK-A') ? 'A' : 'B'
    return { assetCode, kind: 'rack', pod }
  }
  if (assetCode.startsWith('CDU-')) {
    const pod: AidcPodId = assetCode === 'CDU-01' || assetCode === 'CDU-02' ? 'A' : 'B'
    return { assetCode, kind: 'cdu', pod }
  }
  if (assetCode.startsWith('PDU-')) {
    return { assetCode, kind: 'pdu' }
  }
  if (assetCode.startsWith('AMR-DOCK')) {
    return { assetCode, kind: 'amrDock' }
  }
  return { assetCode, kind: 'other' }
}

function computeOrientedFootprint(
  meshes: EvaluatedShapeMesh[],
  rotationY: number
): { footprintX: number; footprintZ: number; heightY: number } {
  let halfLocalX = 0.35
  let halfLocalZ = 0.35
  let maxY = 0.5
  for (const mesh of meshes) {
    halfLocalX = Math.max(halfLocalX, Math.abs(mesh.position[0]) + mesh.size[0] / 2)
    halfLocalZ = Math.max(halfLocalZ, Math.abs(mesh.position[2]) + mesh.size[2] / 2)
    maxY = Math.max(maxY, mesh.position[1] + mesh.size[1] / 2)
  }
  const localW = halfLocalX * 2
  const localD = halfLocalZ * 2
  const cos = Math.abs(Math.cos(rotationY))
  const sin = Math.abs(Math.sin(rotationY))
  return {
    footprintX: Number((localW * cos + localD * sin).toFixed(3)),
    footprintZ: Number((localW * sin + localD * cos).toFixed(3)),
    heightY: Number(maxY.toFixed(3)),
  }
}

export function parsePascalAidcScene(raw: unknown): ParsedAidcScene {
  const root = (raw && typeof raw === 'object' ? raw : {}) as {
    nodes?: Record<string, Record<string, unknown>>
  }
  const nodesMap = root.nodes ?? {}
  const allNodes = Object.values(nodesMap)

  let levelName = 'L1 · 1.92MW GB200 Liquid-Cooled Compute Hall'
  let levelHeightM = 4.2
  for (const node of allNodes) {
    if (node.type === 'level') {
      levelName = String(node.name ?? levelName)
      if (typeof node.height === 'number') {
        levelHeightM = node.height
      }
    }
  }

  const openingsByWallId = new Map<string, ParsedWallOpening[]>()
  for (const node of allNodes) {
    if (node.type === 'door' || node.type === 'window') {
      const wallId = String(node.wallId ?? node.parentId ?? '')
      const pos = Array.isArray(node.position) ? node.position : [0, 1.2, 0]
      const width = Number(node.width ?? 1.4)
      const height = Number(node.height ?? (node.type === 'door' ? 2.3 : 1.8))
      const centerY = Number(pos[1] ?? height / 2)
      const sillHeight = node.type === 'door' ? 0 : Math.max(0.05, centerY - height / 2)
      const list = openingsByWallId.get(wallId) ?? []
      list.push({
        id: String(node.id),
        kind: node.type === 'door' ? 'door' : 'window',
        alongM: Number(pos[0] ?? 0),
        width,
        height,
        sillHeight,
      })
      openingsByWallId.set(wallId, list)
    }
  }

  const walls: ParsedHallWall[] = []
  const zones: ParsedZoneFloor[] = []
  const columns: ParsedSteelColumn[] = []
  const equipment: ParsedEquipmentNode[] = []

  for (const node of allNodes) {
    const nodeType = String(node.type ?? '')
    if (nodeType === 'wall') {
      const start = Array.isArray(node.start) ? node.start : [0, 0]
      const end = Array.isArray(node.end) ? node.end : [1, 0]
      const id = String(node.id)
      walls.push({
        id,
        name: String(node.name ?? 'Wall'),
        start: [Number(start[0] ?? 0), Number(start[1] ?? 0)],
        end: [Number(end[0] ?? 0), Number(end[1] ?? 0)],
        thickness: Number(node.thickness ?? 0.26),
        height: typeof node.height === 'number' ? node.height : levelHeightM,
        color: '#334155',
        openings: openingsByWallId.get(id) ?? [],
      })
    } else if (nodeType === 'zone') {
      const rawPolygon = Array.isArray(node.polygon)
        ? (node.polygon as Array<[number, number]>)
        : []
      if (rawPolygon.length < 3) continue
      const name = String(node.name ?? 'Zone')
      const floorRec = node.floor as
        | { finish?: { properties?: { color?: string } } }
        | undefined
      const finishColor = floorRec?.finish?.properties?.color ?? '#1e293b'
      zones.push({
        id: String(node.id),
        name,
        polygon: rawPolygon.map(([x, z]) => [Number(x), Number(z)]),
        color: finishColor,
        isNocGallery: name.toLowerCase().includes('noc'),
      })
    } else if (nodeType === 'column') {
      const pos = Array.isArray(node.position) ? node.position : [0, 0, 0]
      columns.push({
        id: String(node.id),
        name: String(node.name ?? 'Steel Column'),
        x: Number(pos[0] ?? 0),
        z: Number(pos[2] ?? 0),
        width: Number(node.width ?? 0.45),
        depth: Number(node.depth ?? 0.45),
        height: Number(node.height ?? levelHeightM),
        color: '#475569',
      })
    } else if (nodeType === 'procedural-item') {
      const name = String(node.name ?? 'Equipment')
      const { assetCode, kind, pod } = classifyEquipment(name)
      const pos = Array.isArray(node.position) ? node.position : [0, 0, 0]
      const rot = Array.isArray(node.rotation) ? node.rotation : [0, 0, 0]
      const rotationY = Number(rot[1] ?? 0)
      const params =
        node.parameters && typeof node.parameters === 'object'
          ? (node.parameters as Record<string, number>)
          : {}
      const recipe =
        node.recipe && typeof node.recipe === 'object'
          ? (node.recipe as Record<string, unknown>)
          : {}
      const meshes = evaluateRecipeMeshes(recipe, params)
      const bounds = computeOrientedFootprint(meshes, rotationY)
      equipment.push({
        id: String(node.id),
        assetCode,
        name,
        kind,
        pod,
        x: Number(pos[0] ?? 0),
        y: Number(pos[1] ?? 0),
        z: Number(pos[2] ?? 0),
        rotationY,
        footprintX: bounds.footprintX,
        footprintZ: bounds.footprintZ,
        heightY: bounds.heightY,
        meshes,
      })
    }
  }

  const sortByCode = (a: ParsedEquipmentNode, b: ParsedEquipmentNode) =>
    a.assetCode.localeCompare(b.assetCode, undefined, { numeric: true })

  const racks = equipment.filter((item) => item.kind === 'rack').sort(sortByCode)
  const cdus = equipment.filter((item) => item.kind === 'cdu').sort(sortByCode)
  const pdus = equipment.filter((item) => item.kind === 'pdu').sort(sortByCode)
  const amrDock = equipment.find((item) => item.kind === 'amrDock') ?? null

  return {
    nodeCount: allNodes.length,
    levelName,
    levelHeightM,
    bounds: {
      minX: -12,
      maxX: 12,
      minZ: -8,
      maxZ: 6,
    },
    walls,
    zones,
    columns,
    equipment,
    racks,
    cdus,
    pdus,
    amrDock,
  }
}
