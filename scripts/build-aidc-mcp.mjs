import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT, 'public', 'data')

function createMcpClient() {
  const proc = spawn('npx', ['-y', '@pascal-app/cli', 'mcp', 'connect'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let nextId = 1
  let buffer = ''
  const pending = new Map()

  proc.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8')
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        continue
      }
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
      }
    }
  })

  function request(method, params = {}) {
    const id = nextId++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  function notify(method, params = {}) {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  }

  async function callTool(name, args = {}) {
    const res = await request('tools/call', { name, arguments: args })
    const textBlock = res?.content?.find((c) => c.type === 'text')
    let parsed = res?.structuredContent ?? null
    if (!parsed && textBlock?.text) {
      try {
        parsed = JSON.parse(textBlock.text)
      } catch {
        parsed = { rawText: textBlock.text }
      }
    }
    if (res?.isError) {
      throw new Error(`MCP tool ${name} failed: ${textBlock?.text ?? JSON.stringify(res)}`)
    }
    return parsed
  }

  return {
    async init() {
      await request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'pascal-aidc-mcp-builder', version: '1.0.0' },
      })
      notify('notifications/initialized')
    },
    callTool,
    close() {
      proc.kill()
    },
  }
}

const gb200LiquidRackDesign = {
  version: 1,
  name: 'NVIDIA GB200 NVL72 120kW Liquid-Cooled Compute Rack',
  description: 'High-density 120kW liquid-cooled AI compute rack with direct-to-chip supply and return manifolds, compute trays, NVLink spine, and overhead busway tap.',
  classification: {
    category: 'furniture',
    functionTags: ['electronics'],
    tags: ['aidc', 'gb200', 'liquid-cooling', 'rack'],
  },
  parameters: [
    { id: 'rack_w', label: 'Rack Width', default: 0.78, min: 0.6, max: 0.9, step: 0.02, unit: 'm', axis: 'x' },
    { id: 'rack_h', label: 'Rack Height', default: 2.24, min: 2.0, max: 2.4, step: 0.02, unit: 'm', axis: 'y' },
    { id: 'rack_d', label: 'Rack Depth', default: 1.18, min: 1.0, max: 1.4, step: 0.02, unit: 'm', axis: 'z' },
  ],
  slots: [
    { id: 'chassis', label: 'Obsidian Steel Frame', color: '#111827', finish: 'metal' },
    { id: 'blades', label: 'Compute Tray Bezels', color: '#1f2937', finish: 'metal' },
    { id: 'supply_pipe', label: 'Cold Supply Manifold', color: '#06b6d4', finish: 'metal' },
    { id: 'return_pipe', label: 'Warm Return Manifold', color: '#f97316', finish: 'metal' },
    { id: 'led_strip', label: 'Status Telemetry Bar', color: '#22d3ee', finish: 'glass' },
    { id: 'bus_tap', label: 'Overhead Busway Tap Box', color: '#475569', finish: 'metal' },
  ],
  parts: [
    {
      id: 'cabinet_shell',
      label: 'Main Rack Enclosure',
      count: 1,
      shapes: [
        { id: 'main_box', primitive: 'roundedBox', slot: 'chassis', size: ['rack_w', 'rack_h', 'rack_d'], position: [0, { op: 'div', args: ['rack_h', 2] }, 0] },
        { id: 'front_blade_stack', primitive: 'box', slot: 'blades', size: [0.68, 1.92, 0.06], position: [0, 1.12, -0.58] },
        { id: 'front_led_bar', primitive: 'box', slot: 'led_strip', size: [0.05, 1.86, 0.03], position: [-0.33, 1.12, -0.6] },
      ],
    },
    {
      id: 'liquid_manifolds',
      label: 'Direct-to-Chip Coolant Manifolds & Busway Tap',
      count: 1,
      shapes: [
        { id: 'cold_manifold', primitive: 'cylinder', slot: 'supply_pipe', size: [0.064, 1.96, 0.064], position: [0.28, 1.12, 0.58] },
        { id: 'warm_manifold', primitive: 'cylinder', slot: 'return_pipe', size: [0.064, 1.96, 0.064], position: [-0.28, 1.12, 0.58] },
        { id: 'top_busway_tap', primitive: 'roundedBox', slot: 'bus_tap', size: [0.42, 0.34, 0.44], position: [0, 2.41, 0] },
      ],
    },
  ],
  constraints: [],
}

const cdu600kwDesign = {
  version: 1,
  name: '600kW Liquid-to-Liquid Coolant Distribution Unit (CDU)',
  description: 'Redundant VFD-pumped liquid-to-liquid heat exchanger cabinet supplying PG25 coolant to AI compute racks.',
  classification: {
    category: 'furniture',
    functionTags: ['utility'],
    tags: ['aidc', 'cdu', 'cooling'],
  },
  parameters: [
    { id: 'w', label: 'Width', default: 1.35, min: 1.1, max: 1.6, step: 0.05, unit: 'm', axis: 'x' },
    { id: 'h', label: 'Height', default: 2.12, min: 1.9, max: 2.3, step: 0.05, unit: 'm', axis: 'y' },
    { id: 'd', label: 'Depth', default: 1.15, min: 1.0, max: 1.4, step: 0.05, unit: 'm', axis: 'z' },
  ],
  slots: [
    { id: 'cabinet', label: 'Brushed Steel Housing', color: '#334155', finish: 'metal' },
    { id: 'hmi', label: 'Touch HMI Screen', color: '#38bdf8', finish: 'glass' },
    { id: 'cold_header', label: 'Facility Chilled Supply', color: '#0284c7', finish: 'metal' },
    { id: 'warm_header', label: 'Secondary Warm Return', color: '#ea580c', finish: 'metal' },
  ],
  parts: [
    {
      id: 'cdu_body',
      label: 'CDU Heat Exchanger Body',
      count: 1,
      shapes: [
        { id: 'housing', primitive: 'roundedBox', slot: 'cabinet', size: ['w', 'h', 'd'], position: [0, { op: 'div', args: ['h', 2] }, 0] },
        { id: 'hmi_panel', primitive: 'box', slot: 'hmi', size: [0.42, 0.28, 0.04], position: [0, 1.52, -0.58] },
        { id: 'riser_supply', primitive: 'cylinder', slot: 'cold_header', size: [0.13, 0.68, 0.13], position: [-0.32, 2.46, 0.18] },
        { id: 'riser_return', primitive: 'cylinder', slot: 'warm_header', size: [0.13, 0.68, 0.13], position: [0.32, 2.46, 0.18] },
      ],
    },
  ],
  constraints: [],
}

const pduSwitchgearDesign = {
  version: 1,
  name: '1.2MW Modular Power Distribution & UPS Switchgear',
  description: 'High-current 480V/415V power distribution cabinet feeding overhead rack busways.',
  classification: {
    category: 'furniture',
    functionTags: ['utility'],
    tags: ['aidc', 'pdu', 'ups'],
  },
  parameters: [
    { id: 'pdu_w', label: 'Switchgear Width', default: 1.8, min: 1.4, max: 2.2, step: 0.1, unit: 'm', axis: 'x' },
  ],
  slots: [
    { id: 'enclosure', label: 'Switchgear Slate Steel', color: '#1e293b', finish: 'metal' },
    { id: 'bus_copper', label: 'Copper Bus Accent', color: '#d97706', finish: 'metal' },
    { id: 'meter', label: 'Power Quality Meter', color: '#10b981', finish: 'glass' },
  ],
  parts: [
    {
      id: 'pdu_main',
      label: 'Switchgear Lineup',
      count: 1,
      shapes: [
        { id: 'cab', primitive: 'roundedBox', slot: 'enclosure', size: [1.8, 2.18, 0.88], position: [0, 1.09, 0] },
        { id: 'copper_trim', primitive: 'box', slot: 'bus_copper', size: [1.72, 0.08, 0.05], position: [0, 1.92, -0.45] },
        { id: 'pq_screen', primitive: 'box', slot: 'meter', size: [0.32, 0.22, 0.04], position: [-0.42, 1.48, -0.45] },
      ],
    },
  ],
  constraints: [],
}

const amrDockDesign = {
  version: 1,
  name: 'Autonomous Thermal Inspection AMR Inductive Dock',
  description: 'Floor-mounted inductive charging pad and LiDAR calibration beacon for the autonomous thermal inspection robot.',
  classification: {
    category: 'furniture',
    functionTags: ['electronics'],
    tags: ['aidc', 'amr', 'robot-dock'],
  },
  parameters: [
    { id: 'pdu_w', label: 'Switchgear Width', default: 1.8, min: 1.4, max: 2.2, step: 0.1, unit: 'm', axis: 'x' },
  ],
  slots: [
    { id: 'pad', label: 'Inductive Baseplate', color: '#0f172a', finish: 'metal' },
    { id: 'beacon', label: 'Calibration Mast', color: '#eab308', finish: 'metal' },
    { id: 'ring', label: 'Ready Halo', color: '#22c55e', finish: 'glass' },
  ],
  parts: [
    {
      id: 'dock_base',
      label: 'AMR Charging Pad',
      count: 1,
      shapes: [
        { id: 'base_plate', primitive: 'box', slot: 'pad', size: [1.1, 0.08, 1.1], position: [0, 0.04, 0] },
        { id: 'mast_post', primitive: 'cylinder', slot: 'beacon', size: [0.12, 0.72, 0.12], position: [0, 0.4, -0.42] },
        { id: 'halo_cap', primitive: 'box', slot: 'ring', size: [0.24, 0.08, 0.14], position: [0, 0.78, -0.42] },
      ],
    },
  ],
  constraints: [],
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  spawnSync('npx', ['-y', '@pascal-app/cli', 'stop'], { stdio: 'ignore' })
  const client = createMcpClient()
  const toolLog = []

  async function run(name, args = {}) {
    console.log(`[MCP · AIDC] -> ${name}`)
    const out = await client.callTool(name, args)
    toolLog.push({ tool: name, keys: Object.keys(args) })
    return out
  }

  try {
    await client.init()
    await run('create_project', { name: 'AIDC 1.92MW GB200 Liquid-Cooled Compute Hall' })
    await run('clear_scene', { reason: 'Initialize clean 1.92MW AI Data Center white-space hall' })

    const lvls = await run('list_levels', {})
    const level1Id = lvls.levels[0].id

    const scene0 = await run('get_scene', {})
    const siteNode = Object.values(scene0?.nodes ?? {}).find((n) => n?.type === 'site')
    const patches = [
      { op: 'update', id: level1Id, data: { name: 'L1 · 1.92MW GB200 Liquid-Cooled Compute Hall', height: 4.2 } },
    ]
    if (siteNode?.id) {
      patches.push({
        op: 'update',
        id: siteNode.id,
        data: {
          polygon: {
            type: 'polygon',
            points: [
              [-16, -12],
              [16, -12],
              [16, 14],
              [-16, 14],
            ],
          },
        },
      })
    }
    await run('apply_patch', { patches })

    await run('design_brief', {
      source: 'open',
      axes: {
        action: { kind: 'open', design: 'Build a 1.92MW AI Data Center liquid-cooled compute hall with 16 NVIDIA GB200 NVL72 racks, 4 600kW CDUs, 2 PDU switchgear units, and an AMR robot inspection corridor' },
        size: { kind: 'open', design: 'Single-level 24m by 18m high-bay white-space compute hall and glass NOC observation gallery' },
        form: {
          kind: 'open',
          design: 'Industrial orthogonal high-bay data hall with dual hot-cold contained compute pods and north glass NOC gallery',
          massing: { plan: 'rectangle', volumes: 2, heights: 'one' },
        },
        facade: {
          kind: 'open',
          design: 'Insulated metallic slate panels with wide interior acoustic observation glazing between NOC and compute hall',
          treatment: { cladding: ['metal', 'render'], bands: ['base'], elements: ['curtain-wall'], rhythm: 'regular' },
        },
        pieces: { kind: 'open', design: '16 GB200 NVL72 120kW liquid-cooled racks, 4 600kW liquid-to-liquid CDUs, 2 modular PDU cabinets, and 1 AMR inductive charging dock' },
        openings: { kind: 'open', design: 'Double equipment airlock doors and panoramic NOC interior observation windows' },
        style: { kind: 'open', design: 'Hyperscale Tier-IV AI compute facility white-space architecture' },
        materials: { kind: 'open', design: 'ESD slate raised floor tiles, obsidian steel server racks, cyan supply and orange return coolant manifolds, brushed steel CDUs' },
        dressing: { kind: 'open', design: 'Structured compute rows with generous 2.2m robot inspection aisles around both pods' },
      },
      vision: 'Tier-IV 1.92MW AI Data Center white-space hall housing two 8-rack pods of 120kW GB200 liquid-cooled servers flanked by four 600kW CDUs, dual switchgear lineups, and unobstructed perimeter aisles for autonomous thermal inspection robotics.',
      beyond: {
        textiles: ['None in ISO Class-8 clean compute hall'],
        light: ['Cool 5000K linear cleanroom bay lighting paired with cyan rack telemetry strips'],
        windows: ['Acoustic double-glazed NOC observation ribbon windows along the north wall'],
        walls: ['Fire-rated insulated dark-slate metallic acoustic panels'],
        floor: ['600x600mm perforated ESD raised floor system above chilled-water supply trenches'],
        plants: { none: 'Strict cleanroom data hall environment' },
        objects: ['GB200 NVL72 liquid-cooled racks', '600kW CDU units', 'AMR charging dock'],
        smallFurniture: ['Modular PDU switchgear lineups'],
      },
      rooms: [
        {
          name: 'White-Space GB200 Compute Hall',
          use: 'office',
          distinct: 'Main 24m by 14m raised-floor AI compute room containing Pod A and Pod B liquid-cooled rack rows, 4 CDUs, and AMR inspection loop',
          finishes: { floor: 'Perforated ESD slate floor tiles', walls: 'Insulated metallic panels', tiled: true, skirting: false },
          pieces: ['GB200 liquid-cooled racks', '600kW CDU units', 'PDU switchgear'],
        },
        {
          name: 'NOC Thermal Observation Gallery',
          use: 'office',
          distinct: 'North glass-walled Network Operations Center corridor overlooking both GB200 liquid-cooled pods',
          finishes: { floor: 'Dark anti-static vinyl', walls: 'Acoustic slate panels and interior glass', tiled: false, skirting: false },
          pieces: ['AMR inspection dock'],
        },
      ],
    })

    for (const design of [gb200LiquidRackDesign, cdu600kwDesign, pduSwitchgearDesign, amrDockDesign]) {
      const v = await run('validate_design', { design })
      if (!v?.valid) {
        throw new Error(`Design "${design.name}" failed validate_design: ${JSON.stringify(v)}`)
      }
      console.log(`[MCP · AIDC] Validated "${design.name}"`)
    }

    const computeHall = await run('create_room', {
      levelId: level1Id,
      name: 'White-Space GB200 Compute Hall',
      outdoor: false,
      wallThickness: 0.26,
      polygon: [
        [-12, -8],
        [12, -8],
        [12, 6],
        [-12, 6],
      ],
      doors: [
        { wallIndex: 0, t: 0.5, width: 1.8, height: 2.4 },
        { wallIndex: 2, t: 0.5, width: 1.6, height: 2.3 },
      ],
      windows: [
        { wallIndex: 2, t: 0.22, width: 4.2, height: 1.8, sillHeight: 1.0, style: 'horizontal-bands' },
        { wallIndex: 2, t: 0.78, width: 4.2, height: 1.8, sillHeight: 1.0, style: 'horizontal-bands' },
      ],
    })

    const nocGallery = await run('create_room', {
      levelId: level1Id,
      name: 'NOC Thermal Observation Gallery',
      outdoor: false,
      wallThickness: 0.26,
      polygon: [
        [-12, 6],
        [12, 6],
        [12, 10],
        [-12, 10],
      ],
      doors: [{ wallIndex: 2, t: 0.85, width: 1.4, height: 2.2 }],
      windows: [
        { wallIndex: 2, t: 0.35, width: 4.5, height: 1.5, sillHeight: 1.1, style: 'horizontal-bands' },
      ],
    })

    for (const [cx, cz] of [
      [-11.4, -7.4],
      [0, -7.4],
      [11.4, -7.4],
      [-11.4, 5.4],
      [11.4, 5.4],
    ]) {
      await run('add_column', {
        level: level1Id,
        x: cx,
        z: cz,
        width: 0.45,
        depth: 0.45,
        height: 4.2,
        crossSection: 'rectangular',
        name: `Hall Structural Steel Column (${cx}, ${cz})`,
      })
    }

    const rackPlacements = [
      { id: 'RACK-A1', x: -6.5, z: -2.4, rot: 0 },
      { id: 'RACK-A2', x: -5.3, z: -2.4, rot: 0 },
      { id: 'RACK-A3', x: -4.1, z: -2.4, rot: 0 },
      { id: 'RACK-A4', x: -2.9, z: -2.4, rot: 0 },
      { id: 'RACK-A5', x: -6.5, z: 0.8, rot: Math.PI },
      { id: 'RACK-A6', x: -5.3, z: 0.8, rot: Math.PI },
      { id: 'RACK-A7', x: -4.1, z: 0.8, rot: Math.PI },
      { id: 'RACK-A8', x: -2.9, z: 0.8, rot: Math.PI },
      { id: 'RACK-B1', x: 2.9, z: -2.4, rot: 0 },
      { id: 'RACK-B2', x: 4.1, z: -2.4, rot: 0 },
      { id: 'RACK-B3', x: 5.3, z: -2.4, rot: 0 },
      { id: 'RACK-B4', x: 6.5, z: -2.4, rot: 0 },
      { id: 'RACK-B5', x: 2.9, z: 0.8, rot: Math.PI },
      { id: 'RACK-B6', x: 4.1, z: 0.8, rot: Math.PI },
      { id: 'RACK-B7', x: 5.3, z: 0.8, rot: Math.PI },
      { id: 'RACK-B8', x: 6.5, z: 0.8, rot: Math.PI },
    ]

    for (const r of rackPlacements) {
      await run('place_design', {
        design: gb200LiquidRackDesign,
        hostId: level1Id,
        position: [r.x, 0, r.z],
        rotation: r.rot,
        name: `${r.id} · GB200 NVL72 120kW`,
      })
    }

    const cduPlacements = [
      { id: 'CDU-01', x: -8.6, z: -2.4, rot: Math.PI / 2 },
      { id: 'CDU-02', x: -8.6, z: 0.8, rot: Math.PI / 2 },
      { id: 'CDU-03', x: 8.6, z: -2.4, rot: -Math.PI / 2 },
      { id: 'CDU-04', x: 8.6, z: 0.8, rot: -Math.PI / 2 },
    ]
    for (const c of cduPlacements) {
      await run('place_design', {
        design: cdu600kwDesign,
        hostId: level1Id,
        position: [c.x, 0, c.z],
        rotation: c.rot,
        name: `${c.id} · 600kW Liquid CDU`,
      })
    }

    await run('place_design', {
      design: pduSwitchgearDesign,
      hostId: level1Id,
      position: [-8.5, 0, 4.7],
      rotation: 0,
      name: 'PDU-WEST · 1.2MW Busway Feed',
    })
    await run('place_design', {
      design: pduSwitchgearDesign,
      hostId: level1Id,
      position: [8.5, 0, 4.7],
      rotation: 0,
      name: 'PDU-EAST · 1.2MW Busway Feed',
    })

    await run('place_design', {
      design: amrDockDesign,
      hostId: level1Id,
      position: [-10.2, 0, -6.2],
      rotation: 0,
      name: 'AMR-DOCK-01 · Thermal Rover Base',
    })

    const sceneAfter = await run('get_scene', {})
    const wallIds = Object.values(sceneAfter?.nodes ?? {})
      .filter((n) => n?.type === 'wall' || n?.type === 'column')
      .map((n) => n.id)
    if (wallIds.length > 0) {
      await run('paint', { targets: wallIds, color: '#334155' })
    }

    for (const [res, color] of [
      [computeHall, '#1e293b'],
      [nocGallery, '#0f172a'],
    ]) {
      const zid = res?.zoneId ?? res?.id
      if (!zid) continue
      await run('set_zone_intent', {
        zoneId: zid,
        patch: {
          floor: {
            finish: {
              preset: 'stone',
              properties: { color, roughness: 0.42, metalness: 0.08 },
            },
          },
        },
      })
    }

    const verifyRes = await run('verify_scene', {})
    const collisionsRes = await run('check_collisions', {})
    const exported = await run('export_json', {})
    const rawJson =
      typeof exported?.json === 'string'
        ? exported.json
        : JSON.stringify(exported?.scene ?? exported, null, 2)
    const parsedScene = JSON.parse(rawJson)
    const nodeList = Object.values(parsedScene?.nodes ?? {})

    await run('save_scene', {
      id: 'aidc-gb200-1920kw-thermal-twin',
      name: 'AIDC 1.92MW GB200 Liquid-Cooled Compute Hall',
      saveMode: 'checkpoint',
      replace: true,
    })

    fs.writeFileSync(path.join(OUT_DIR, 'aidc-hall-build.json'), rawJson, 'utf8')
    const manifest = {
      projectId: 'pascal-aidc-thermal-twin',
      generator: '@pascal-app/cli v1.1.6 MCP stdio JSON-RPC 2.0',
      generatedAtIso: new Date().toISOString(),
      toolCallCount: toolLog.length,
      nodeCount: nodeList.length,
      collisionsCount: Array.isArray(collisionsRes?.collisions) ? collisionsRes.collisions.length : 0,
      verifyIssueCount: verifyRes?.issueCount ?? 0,
      itCapacityKw: 1920,
      rackCount: 16,
      cduCount: 4,
      racks: rackPlacements,
      cdus: cduPlacements,
      amrDock: { id: 'AMR-DOCK-01', x: -10.2, z: -6.2 },
    }
    fs.writeFileSync(path.join(OUT_DIR, 'aidc-mcp-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
    console.log(
      `[MCP · AIDC] Built 1.92MW hall in ${manifest.toolCallCount} MCP calls · ${manifest.nodeCount} nodes · collisions=${manifest.collisionsCount}`
    )
  } finally {
    client.close()
    spawnSync('npx', ['-y', '@pascal-app/cli', 'stop'], { stdio: 'ignore' })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
