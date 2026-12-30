import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Bot,
  Camera,
  Check,
  Columns2,
  Copy,
  Cpu,
  Flame,
  Gauge,
  Globe,
  Layers,
  Mail,
  Phone,
  Radio,
  RefreshCw,
  ShieldAlert,
  Thermometer,
  Wifi,
  X,
} from 'lucide-react'
import { AidcThermalCanvas3D } from './components/AidcThermalCanvas3D'
import { computeAstarRoverPath } from './domain/astarPathfinder'
import { parsePascalAidcScene } from './domain/pascalAidcParser'
import {
  AUTHOR_CONTACTS,
  CAMERA_STOPS,
  CAMERA_STOP_ORDER,
  MQTT_TELEMETRY_TOPIC,
  SCENARIO_CATALOG,
  SCENARIO_ORDER,
  solveAidcThermalField,
} from './domain/thermalFieldSolver'
import type {
  AppLang,
  CameraStopId,
  FaultScenarioId,
  HallTelemetryFrame,
  ParsedAidcScene,
  VisualStyleMode,
} from './domain/types'

interface AidcManifestMeta {
  toolCallCount?: number
  nodeCount?: number
  itCapacityKw?: number
}

const DEFAULT_WS_URL = 'ws://127.0.0.1:8765/ws/telemetry'
const BACKEND_START_CMD = '.venv/bin/python backend/telemetry_server.py'

function readQueryParam(key: string): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get(key)
}

export function App() {
  const [lang, setLang] = useState<AppLang>(() =>
    readQueryParam('lang')?.toLowerCase() === 'en' ? 'en' : 'zh'
  )
  const [scenarioId, setScenarioId] = useState<FaultScenarioId>(() => {
    const raw = readQueryParam('scenario') as FaultScenarioId | null
    return raw && raw in SCENARIO_CATALOG ? raw : 'NOMINAL'
  })
  const [keepOutTempC, setKeepOutTempC] = useState<number>(42)
  const [visualStyle, setVisualStyle] = useState<VisualStyleMode>(() =>
    readQueryParam('style') === 'whitebox' ? 'whitebox' : 'cleanroom'
  )
  const [cameraStop, setCameraStop] = useState<CameraStopId>(() => {
    const raw = readQueryParam('stop') as CameraStopId | null
    return raw && raw in CAMERA_STOPS ? raw : 'hallOverview'
  })
  const [showVolumetricPlume, setShowVolumetricPlume] = useState<boolean>(true)
  const [showFloorHeatmap, setShowFloorHeatmap] = useState<boolean>(true)

  const [splitCompare, setSplitCompare] = useState<boolean>(false)
  const [splitPct, setSplitPct] = useState<number>(50)

  const [streamModalOpen, setStreamModalOpen] = useState<boolean>(false)
  const [wsEndpoint, setWsEndpoint] = useState<string>(DEFAULT_WS_URL)
  const [wsStatus, setWsStatus] = useState<'local' | 'connecting' | 'connected' | 'error'>('local')
  const [liveWsFrame, setLiveWsFrame] = useState<HallTelemetryFrame | null>(null)
  const [copiedCmd, setCopiedCmd] = useState<boolean>(false)

  const [scene, setScene] = useState<ParsedAidcScene | null>(null)
  const [manifestMeta, setManifestMeta] = useState<{ calls: number; nodes: number }>({
    calls: 48,
    nodes: 49,
  })
  const [loadError, setLoadError] = useState<string | null>(null)
  const [localTick, setLocalTick] = useState<number>(0)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const draggingSplitRef = useRef<boolean>(false)
  const wsRef = useRef<WebSocket | null>(null)

  useEffect(() => {
    let cancelled = false
    async function loadAidcAssets() {
      try {
        const res = await fetch('./data/aidc-hall-build.json')
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const rawJson: unknown = await res.json()
        if (cancelled) return
        const parsed = parsePascalAidcScene(rawJson)
        setScene(parsed)

        const manifestRes = await fetch('./data/aidc-mcp-manifest.json').catch(() => null)
        if (manifestRes && manifestRes.ok) {
          const meta = (await manifestRes.json()) as AidcManifestMeta
          if (!cancelled) {
            setManifestMeta({
              calls: meta.toolCallCount ?? 48,
              nodes: meta.nodeCount ?? parsed.nodeCount,
            })
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err))
        }
      }
    }
    void loadAidcAssets()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (wsStatus === 'connected') return
    const timer = window.setInterval(() => {
      setLocalTick((prev) => prev + 1)
    }, 250)
    return () => window.clearInterval(timer)
  }, [wsStatus])

  const closeWebSocket = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.onopen = null
      wsRef.current.onmessage = null
      wsRef.current.onerror = null
      wsRef.current.onclose = null
      wsRef.current.close()
      wsRef.current = null
    }
  }, [])

  const connectWebSocket = useCallback(
    (targetUrl: string) => {
      closeWebSocket()
      setWsStatus('connecting')
      try {
        const socket = new WebSocket(targetUrl)
        wsRef.current = socket
        socket.onopen = () => {
          setWsStatus('connected')
          socket.send(
            JSON.stringify({
              type: 'set_scenario',
              scenarioId,
            })
          )
        }
        socket.onmessage = (event) => {
          try {
            const parsed = JSON.parse(String(event.data)) as HallTelemetryFrame
            if (parsed && parsed.thermalGrid && Array.isArray(parsed.racks)) {
              setLiveWsFrame(parsed)
              setScenarioId(parsed.scenarioId)
            }
          } catch {
            return
          }
        }
        socket.onerror = () => {
          setWsStatus('error')
        }
        socket.onclose = () => {
          wsRef.current = null
          setWsStatus((curr) => (curr === 'connected' ? 'local' : curr))
        }
      } catch {
        setWsStatus('error')
      }
    },
    [closeWebSocket, scenarioId]
  )

  useEffect(() => {
    return () => closeWebSocket()
  }, [closeWebSocket])

  const switchToLocalSolver = useCallback(() => {
    closeWebSocket()
    setLiveWsFrame(null)
    setWsStatus('local')
  }, [closeWebSocket])

  const handleSelectScenario = useCallback((nextScenario: FaultScenarioId) => {
    setScenarioId(nextScenario)
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'set_scenario',
          scenarioId: nextScenario,
        })
      )
    }
  }, [])

  const updateSplitFromPointer = useCallback((clientX: number) => {
    const container = viewportRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    if (rect.width <= 0) return
    const pct = Math.max(8, Math.min(92, ((clientX - rect.left) / rect.width) * 100))
    setSplitPct(pct)
  }, [])

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      if (!draggingSplitRef.current) return
      updateSplitFromPointer(e.clientX)
    }
    const handleUp = () => {
      draggingSplitRef.current = false
    }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
    }
  }, [updateSplitFromPointer])

  const toggleSplitCurtain = useCallback(() => {
    setSplitCompare((prev) => {
      const next = !prev
      if (next) {
        setVisualStyle('cleanroom')
        setCameraStop('hallOverview')
        setSplitPct(50)
      }
      return next
    })
  }, [])

  const copyBackendCmd = useCallback(() => {
    void navigator.clipboard?.writeText(BACKEND_START_CMD)
    setCopiedCmd(true)
    window.setTimeout(() => setCopiedCmd(false), 1800)
  }, [])

  const localTelemetry = useMemo(() => {
    if (!scene) return null
    return solveAidcThermalField(scene, scenarioId, localTick)
  }, [scene, scenarioId, localTick])

  const activeTelemetry =
    wsStatus === 'connected' && liveWsFrame ? liveWsFrame : localTelemetry

  const pathResult = useMemo(() => {
    if (!scene || !activeTelemetry) return null
    return computeAstarRoverPath(scene, activeTelemetry, keepOutTempC)
  }, [scene, activeTelemetry, keepOutTempC])

  const sortedRacksForInspector = useMemo(() => {
    if (!activeTelemetry) return []
    const rank = { CRITICAL: 0, WARNING: 1, NOMINAL: 2 }
    return [...activeTelemetry.racks].sort((a, b) => {
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status]
      return b.coolantOutletC - a.coolantOutletC
    })
  }, [activeTelemetry])

  const rawFramePreview = useMemo(() => {
    if (!activeTelemetry) return ''
    return JSON.stringify(
      {
        scenarioId: activeTelemetry.scenarioId,
        timestampIso: activeTelemetry.timestampIso,
        tick: activeTelemetry.tick,
        source: activeTelemetry.source,
        mqttTopic: activeTelemetry.mqttTopic,
        totalItLoadMw: activeTelemetry.totalItLoadMw,
        facilityLoadMw: activeTelemetry.facilityLoadMw,
        pue: activeTelemetry.pue,
        podAMaxTempC: activeTelemetry.thermalGrid.podAMaxTempC,
        podBMaxTempC: activeTelemetry.thermalGrid.podBMaxTempC,
        hotspot: [activeTelemetry.thermalGrid.hotspotX, activeTelemetry.thermalGrid.hotspotZ],
        cdus: activeTelemetry.cdus,
        sampleRacks: sortedRacksForInspector.slice(0, 3),
        gridCellsCount: activeTelemetry.thermalGrid.temperaturesC.length,
      },
      null,
      2
    )
  }, [activeTelemetry, sortedRacksForInspector])

  if (loadError) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-950 font-mono text-sm text-rose-400">
        AIDC Pascal Scene Load Error: {loadError}
      </div>
    )
  }

  if (!scene || !activeTelemetry || !pathResult) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-950 font-mono text-sm text-cyan-300">
        {lang === 'zh'
          ? '正在加载 1.92MW NVIDIA GB200 液冷智算中心 3D 热场与 A* 巡检数字孪生...'
          : 'Loading 1.92MW NVIDIA GB200 Liquid-Cooled AIDC 3D Thermal & A* Twin...'}
      </div>
    )
  }

  const studioRenderSrc =
    activeTelemetry.scenarioId === 'NOMINAL'
      ? './renders/aidc-nominal.jpg'
      : './renders/aidc-hotspot.jpg'

  const isFault = activeTelemetry.scenarioId !== 'NOMINAL'

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 select-none">
      <header className="absolute inset-x-0 top-0 z-30 flex h-14 items-center justify-between border-b border-slate-800/90 bg-slate-950/92 px-3 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-300">
            <Cpu className="h-4 w-4" />
          </div>
          <div className="leading-tight truncate">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold tracking-wide text-slate-100 sm:text-sm">
                {lang === 'zh'
                  ? '1.92MW GB200 液冷智算中心 · 3D 热场与 A* 巡检孪生'
                  : '1.92MW GB200 Liquid-Cooled AIDC · 3D Thermal & A* Twin'}
              </span>
              <span className="hidden rounded border border-cyan-500/30 bg-cyan-950/60 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300 xl:inline-block">
                Pascal MCP {manifestMeta.nodes} Nodes · {manifestMeta.calls} Calls
              </span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400">
              <span>
                IT <strong className="text-cyan-300">{activeTelemetry.totalItLoadMw.toFixed(2)} MW</strong>
              </span>
              <span>
                PUE{' '}
                <strong className={isFault ? 'text-amber-300' : 'text-emerald-300'}>
                  {activeTelemetry.pue.toFixed(2)}
                </strong>
              </span>
              <span>
                Peak{' '}
                <strong className={isFault ? 'text-rose-400' : 'text-cyan-300'}>
                  {activeTelemetry.thermalGrid.maxTempC.toFixed(1)}°C
                </strong>
              </span>
            </div>
          </div>
        </div>

        <nav
          aria-label="Author Contact Links"
          className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-800 bg-slate-900/80 px-2 py-1 text-[11px] lg:flex"
        >
          <a
            href={AUTHOR_CONTACTS.xUrl}
            target="_blank"
            rel="noreferrer"
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-cyan-300 transition hover:bg-cyan-500/15"
          >
            <span>X {AUTHOR_CONTACTS.xHandle}</span>
          </a>
          <span className="text-slate-700">|</span>
          <a
            href={AUTHOR_CONTACTS.emailUrl}
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-slate-200 transition hover:bg-slate-800 hover:text-cyan-300"
          >
            <Mail className="h-3 w-3 shrink-0 text-cyan-400" />
            <span>{AUTHOR_CONTACTS.email}</span>
          </a>
          <span className="text-slate-700">|</span>
          <a
            href={AUTHOR_CONTACTS.whatsappUrl}
            target="_blank"
            rel="noreferrer"
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-emerald-300 transition hover:bg-emerald-500/15"
          >
            <Phone className="h-3 w-3 shrink-0 text-emerald-400" />
            <span>{AUTHOR_CONTACTS.phoneDisplay}</span>
          </a>
        </nav>

        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <button
            type="button"
            onClick={() => setStreamModalOpen(true)}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              wsStatus === 'connected'
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-slate-900/90 text-slate-200 hover:border-cyan-500/40'
            }`}
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                wsStatus === 'connected' ? 'animate-pulse bg-emerald-400' : 'bg-cyan-400'
              }`}
            />
            <Radio className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">
              {wsStatus === 'connected'
                ? liveWsFrame?.mqttConnected
                  ? lang === 'zh'
                    ? 'FastAPI+MQTT 实时流'
                    : 'FastAPI+MQTT Live'
                  : lang === 'zh'
                    ? 'FastAPI 实时流 (5Hz)'
                    : 'FastAPI WS Live (5Hz)'
                : lang === 'zh'
                  ? '4Hz 热场求解 / 流协议'
                  : '4Hz PDE / Stream'}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleSplitCurtain}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              splitCompare
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                : 'border-slate-700 bg-slate-900/90 text-slate-200 hover:border-cyan-500/40'
            }`}
          >
            <Columns2 className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden md:inline">
              {lang === 'zh' ? '3D vs 渲染卷帘' : '3D vs Render Split'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setLang((prev) => (prev === 'zh' ? 'en' : 'zh'))}
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1.5 font-mono text-xs text-cyan-300 transition hover:border-cyan-500/50"
          >
            <Globe className="h-3.5 w-3.5 shrink-0" />
            <span>{lang === 'zh' ? '中文 / EN' : 'EN / 中文'}</span>
          </button>
        </div>
      </header>

      <main ref={viewportRef} className="relative h-full w-full pt-14">
        <div className="relative h-full w-full">
          <AidcThermalCanvas3D
            scene={scene}
            telemetry={activeTelemetry}
            pathResult={pathResult}
            visualStyle={visualStyle}
            cameraStop={cameraStop}
            showVolumetricPlume={showVolumetricPlume}
            showFloorHeatmap={showFloorHeatmap}
          />

          {splitCompare && (
            <>
              <div
                className="pointer-events-none absolute inset-0 overflow-hidden"
                style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
              >
                <img
                  src={studioRenderSrc}
                  alt="AIDC Photorealistic Studio Render"
                  className="h-full w-full object-cover"
                />
                <div className="absolute top-3 right-4 rounded-md border border-amber-400/50 bg-slate-950/85 px-2.5 py-1 font-mono text-[11px] text-amber-200 backdrop-blur">
                  {activeTelemetry.scenarioId === 'NOMINAL'
                    ? lang === 'zh'
                      ? '对标级高精渲染 · aidc-nominal.jpg'
                      : 'Studio Reference Render · aidc-nominal.jpg'
                    : lang === 'zh'
                      ? '故障热斑高精渲染 · aidc-hotspot.jpg'
                      : 'Fault Hotspot Studio Render · aidc-hotspot.jpg'}
                </div>
              </div>

              <div
                className="pointer-events-none absolute top-3 left-4 rounded-md border border-cyan-400/50 bg-slate-950/85 px-2.5 py-1 font-mono text-[11px] text-cyan-200 backdrop-blur"
              >
                {lang === 'zh'
                  ? '实时 Three.js 3D 热场与 A* 巡检画布'
                  : 'Live Three.js WebGL Thermal & A* Twin'}
              </div>

              <div
                role="slider"
                aria-label="3D vs Studio Render Split Slider"
                aria-valuemin={8}
                aria-valuemax={92}
                aria-valuenow={Math.round(splitPct)}
                tabIndex={0}
                onPointerDown={(e) => {
                  draggingSplitRef.current = true
                  updateSplitFromPointer(e.clientX)
                }}
                style={{ left: `${splitPct}%` }}
                className="absolute inset-y-0 z-20 w-1 -translate-x-1/2 cursor-ew-resize bg-amber-400 shadow-[0_0_16px_rgba(251,191,36,0.8)]"
              >
                <div className="absolute top-1/2 left-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-amber-300 bg-slate-950 text-amber-300 shadow-lg">
                  <Columns2 className="h-4 w-4" />
                </div>
              </div>
            </>
          )}
        </div>

        {!splitCompare && (
          <aside className="absolute top-17 bottom-16 left-3 z-20 flex w-76 flex-col gap-2.5 overflow-y-auto pr-1 sm:w-80">
            <section className="rounded-xl border border-slate-800/90 bg-slate-950/88 p-3 backdrop-blur-md">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-cyan-300">
                  <Flame className="h-3.5 w-3.5" />
                  {lang === 'zh' ? '液冷热故障工况注入' : 'Thermal Fault Scenarios'}
                </span>
                <span className="font-mono text-[10px] text-slate-400">48×28 · 0.5m PDE</span>
              </div>

              <div className="flex flex-col gap-1.5">
                {SCENARIO_ORDER.map((id) => {
                  const spec = SCENARIO_CATALOG[id]
                  const active = activeTelemetry.scenarioId === id
                  const isCrit = spec.severity === 'CRITICAL'
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelectScenario(id)}
                      className={`rounded-lg border p-2 text-left transition ${
                        active
                          ? isCrit
                            ? 'border-rose-500/70 bg-rose-950/45 text-rose-100'
                            : 'border-cyan-400/70 bg-cyan-950/45 text-cyan-100'
                          : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold">
                          {lang === 'zh' ? spec.labelZh : spec.labelEn}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                            isCrit
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          {lang === 'zh' ? spec.badgeZh : spec.badgeEn}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-slate-400">
                        {lang === 'zh' ? spec.summaryZh : spec.summaryEn}
                      </p>
                    </button>
                  )
                })}
              </div>
            </section>

            <section className="rounded-xl border border-slate-800/90 bg-slate-950/88 p-3 backdrop-blur-md">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                  <Bot className="h-3.5 w-3.5" />
                  {lang === 'zh' ? 'AMR A* 动态热禁区规划' : 'AMR A* Thermal Keep-Out'}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    pathResult.rerouted
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-cyan-500/20 text-cyan-300'
                  }`}
                >
                  {pathResult.rerouted
                    ? lang === 'zh'
                      ? 'A* 已动态绕行'
                      : 'A* REROUTED'
                    : lang === 'zh'
                      ? '最优直达巡检'
                      : 'DIRECT ROUTE'}
                </span>
              </div>

              <label className="block">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-slate-300">
                    {lang === 'zh' ? 'AMR 禁入温度阈值' : 'AMR Keep-Out Threshold'}
                  </span>
                  <span className="font-mono font-bold text-amber-300">{keepOutTempC}°C</span>
                </div>
                <input
                  type="range"
                  min={36}
                  max={52}
                  step={1}
                  value={keepOutTempC}
                  onChange={(e) => setKeepOutTempC(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-emerald-400"
                />
                <div className="mt-0.5 flex justify-between font-mono text-[10px] text-slate-500">
                  <span>36°C</span>
                  <span>42°C</span>
                  <span>48°C</span>
                  <span>52°C</span>
                </div>
              </label>

              <div className="mt-2.5 grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-2">
                  <div className="text-[10px] text-slate-400">
                    {lang === 'zh' ? '安全路径 / 基准最短' : 'Safe / Baseline Dist'}
                  </div>
                  <div className="mt-0.5 font-semibold text-emerald-300">
                    {pathResult.distanceM}m{' '}
                    <span className="text-slate-500">/ {pathResult.baselineDistanceM}m</span>
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-2">
                  <div className="text-[10px] text-slate-400">
                    {lang === 'zh' ? '路径最高温度' : 'Max Path Temp'}
                  </div>
                  <div className="mt-0.5 font-semibold text-cyan-300">
                    {pathResult.maxPathTempC.toFixed(1)}°C{' '}
                    {pathResult.rerouted && (
                      <span className="text-rose-400">
                        (vs {pathResult.baselineMaxPathTempC.toFixed(0)}°C)
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-2">
                  <div className="text-[10px] text-slate-400">
                    {lang === 'zh' ? '规避高温网格数' : 'Avoided Hot Cells'}
                  </div>
                  <div className="mt-0.5 font-semibold text-amber-300">
                    {pathResult.avoidedHotCells} cells
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-2">
                  <div className="text-[10px] text-slate-400">
                    {lang === 'zh' ? '热像仪安全视距' : 'Camera Standoff'}
                  </div>
                  <div className="mt-0.5 font-semibold text-slate-200">
                    {pathResult.targetStandOffM > 0
                      ? `${pathResult.targetStandOffM.toFixed(2)}m (${pathResult.targetFocusId})`
                      : lang === 'zh'
                        ? '常规巡逻点'
                        : 'Patrol Loop'}
                  </div>
                </div>
              </div>
            </section>

            <section className="rounded-xl border border-slate-800/90 bg-slate-950/88 p-3 backdrop-blur-md">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <Layers className="h-3.5 w-3.5 text-cyan-400" />
                {lang === 'zh' ? '3D 体素与建筑材质层' : '3D Voxel & Material Layers'}
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setVisualStyle('cleanroom')}
                  className={`rounded-lg border px-2 py-1.5 font-medium transition ${
                    visualStyle === 'cleanroom'
                      ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {lang === 'zh' ? '洁净室建筑材质' : 'Cleanroom Mat'}
                </button>
                <button
                  type="button"
                  onClick={() => setVisualStyle('whitebox')}
                  className={`rounded-lg border px-2 py-1.5 font-medium transition ${
                    visualStyle === 'whitebox'
                      ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {lang === 'zh' ? 'Pascal 白模结构' : 'Pascal Whitebox'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowVolumetricPlume((v) => !v)}
                  className={`rounded-lg border px-2 py-1.5 font-medium transition ${
                    showVolumetricPlume
                      ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {lang === 'zh' ? '3D 体素热羽流' : '3D Voxel Plume'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowFloorHeatmap((v) => !v)}
                  className={`rounded-lg border px-2 py-1.5 font-medium transition ${
                    showFloorHeatmap
                      ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {lang === 'zh' ? '地板热力网格' : 'Floor Heatmap'}
                </button>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-2 text-[11px] lg:hidden">
                <a
                  href={AUTHOR_CONTACTS.xUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-cyan-300 underline"
                >
                  {AUTHOR_CONTACTS.xHandle}
                </a>
                <a href={AUTHOR_CONTACTS.emailUrl} className="font-mono text-slate-300 underline">
                  {AUTHOR_CONTACTS.email}
                </a>
                <a
                  href={AUTHOR_CONTACTS.whatsappUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-emerald-300 underline"
                >
                  {AUTHOR_CONTACTS.phoneDisplay}
                </a>
              </div>
            </section>
          </aside>
        )}

        {!splitCompare && (
          <aside className="hidden xl:flex absolute top-17 bottom-16 right-3 z-20 w-80 flex-col gap-2.5 overflow-y-auto pl-1">
            <section className="rounded-xl border border-slate-800/90 bg-slate-950/88 p-3 backdrop-blur-md">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-cyan-300">
                  <Thermometer className="h-3.5 w-3.5" />
                  {lang === 'zh' ? '双集群热隔离对比' : 'Dual-Pod Thermal Isolation'}
                </span>
                <span className="font-mono text-[10px] text-slate-400">
                  Facility {activeTelemetry.facilityLoadMw.toFixed(2)} MW
                </span>
              </div>

              <div className="space-y-2 font-mono text-xs">
                <div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">Pod A (West · RACK-A1..A8)</span>
                    <span className="text-emerald-300">
                      {activeTelemetry.thermalGrid.podAMaxTempC.toFixed(1)}°C (&lt;34°C)
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full bg-emerald-400 transition-all"
                      style={{
                        width: `${Math.min(100, (activeTelemetry.thermalGrid.podAMaxTempC / 68) * 100)}%`,
                      }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">Pod B (East · RACK-B1..B8)</span>
                    <span className={isFault ? 'text-rose-400 font-bold' : 'text-cyan-300'}>
                      {activeTelemetry.thermalGrid.podBMaxTempC.toFixed(1)}°C
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full transition-all ${
                        isFault ? 'bg-rose-500' : 'bg-cyan-400'
                      }`}
                      style={{
                        width: `${Math.min(100, (activeTelemetry.thermalGrid.podBMaxTempC / 68) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="mt-2.5 space-y-1 border-t border-slate-800/80 pt-2">
                {activeTelemetry.activeAlerts.slice(0, 3).map((alert, i) => (
                  <div
                    key={`alert_${i}`}
                    className={`flex items-start gap-1.5 rounded px-2 py-1 font-mono text-[10px] ${
                      isFault
                        ? 'bg-rose-950/50 text-rose-200'
                        : 'bg-emerald-950/40 text-emerald-200'
                    }`}
                  >
                    {isFault ? (
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-rose-400" />
                    ) : (
                      <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                    )}
                    <span>{alert}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-slate-800/90 bg-slate-950/88 p-3 backdrop-blur-md">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-sky-300">
                  <Gauge className="h-3.5 w-3.5" />
                  {lang === 'zh' ? '4× 600kW 液冷分配单元 (CDU)' : '4× 600kW Liquid CDUs'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                {activeTelemetry.cdus.map((cdu) => (
                  <div
                    key={cdu.cduId}
                    className={`rounded-lg border p-2 ${
                      cdu.status === 'CRITICAL'
                        ? 'border-rose-500/60 bg-rose-950/40'
                        : cdu.status === 'WARNING'
                          ? 'border-amber-500/50 bg-amber-950/30'
                          : 'border-slate-800 bg-slate-900/70'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span>{cdu.cduId}</span>
                      <span
                        className={
                          cdu.status === 'CRITICAL'
                            ? 'text-rose-400'
                            : cdu.status === 'WARNING'
                              ? 'text-amber-300'
                              : 'text-emerald-300'
                        }
                      >
                        {cdu.pumpRpm} RPM
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      {cdu.secondarySupplyC}°C → {cdu.secondaryReturnC}°C · {cdu.primaryFlowLpm}L/m
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-slate-800/90 bg-slate-950/88 p-3 backdrop-blur-md">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-200">
                  <Activity className="h-3.5 w-3.5 text-cyan-400" />
                  {lang === 'zh' ? 'GB200 NVL72 机柜遥测 (Top 6)' : 'GB200 NVL72 Rack Telemetry'}
                </span>
                <span className="font-mono text-[10px] text-slate-400">16 Racks</span>
              </div>

              <div className="space-y-1 font-mono text-[11px]">
                {sortedRacksForInspector.slice(0, 6).map((rack) => (
                  <div
                    key={rack.rackId}
                    className={`flex items-center justify-between rounded border px-2 py-1 ${
                      rack.status === 'CRITICAL'
                        ? 'border-rose-500/50 bg-rose-950/35 text-rose-100'
                        : rack.status === 'WARNING'
                          ? 'border-amber-500/40 bg-amber-950/25 text-amber-100'
                          : 'border-slate-800/90 bg-slate-900/60 text-slate-300'
                    }`}
                  >
                    <div>
                      <span className="font-semibold">{rack.rackId}</span>
                      <span className="ml-1.5 text-[10px] text-slate-400">
                        {rack.itLoadKw}kW · {rack.flowLpm}L/m
                      </span>
                    </div>
                    <div className="text-right">
                      <span
                        className={
                          rack.status === 'CRITICAL'
                            ? 'font-bold text-rose-300'
                            : rack.status === 'WARNING'
                              ? 'text-amber-300'
                              : 'text-cyan-300'
                        }
                      >
                        Out {rack.coolantOutletC}°C
                      </span>
                      <span className="ml-1.5 text-[10px] text-slate-400">
                        GPU {rack.gpuJunctionC}°C
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        )}

        <div className="absolute inset-x-0 bottom-3 z-20 flex justify-center px-3 pointer-events-none">
          <div className="pointer-events-auto flex max-w-full items-center gap-1.5 overflow-x-auto whitespace-nowrap rounded-xl border border-slate-800/90 bg-slate-950/90 px-2.5 py-1.5 backdrop-blur-md">
            <Camera className="hidden h-3.5 w-3.5 shrink-0 text-cyan-400 sm:block" />
            {CAMERA_STOP_ORDER.map((stopId) => {
              const spec = CAMERA_STOPS[stopId]
              const active = cameraStop === stopId
              return (
                <button
                  key={stopId}
                  type="button"
                  onClick={() => {
                    if (splitCompare && stopId !== 'hallOverview') {
                      setSplitCompare(false)
                    }
                    setCameraStop(stopId)
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/60'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  {lang === 'zh' ? spec.labelZh : spec.labelEn}
                </button>
              )
            })}
          </div>
        </div>
      </main>

      {streamModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Wifi className="h-4 w-4 text-cyan-400" />
                <h2 className="text-sm font-bold text-slate-100">
                  {lang === 'zh'
                    ? '实时遥测流协议 · FastAPI WebSocket + MQTT 桥接'
                    : 'Live Telemetry Streaming Protocol · FastAPI WebSocket + MQTT'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setStreamModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                <div>
                  <div className="text-[11px] text-slate-400">
                    {lang === 'zh' ? '当前运行引擎模式' : 'Active Telemetry Engine Mode'}
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-cyan-300">
                    {wsStatus === 'connected'
                      ? liveWsFrame?.mqttConnected
                        ? lang === 'zh'
                          ? 'Live FastAPI WebSocket (5Hz) · MQTT Broker 已连接'
                          : 'Live FastAPI WebSocket (5Hz) · MQTT Broker Connected'
                        : lang === 'zh'
                          ? 'Live FastAPI WebSocket 已连接 (5Hz · MQTT 未配置)'
                          : 'Live FastAPI WebSocket Connected (5Hz · No MQTT Broker)'
                      : lang === 'zh'
                        ? '内置 4Hz 热场求解 · 60fps WebGL (零外部依赖)'
                        : 'Built-in 4Hz PDE Solver · 60fps WebGL'}
                  </div>
                </div>
                <span className="rounded-md border border-cyan-500/30 bg-cyan-950/50 px-2.5 py-1 font-mono text-[11px] text-cyan-300">
                  MQTT Topic: {MQTT_TELEMETRY_TOPIC}
                </span>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-300">
                  {lang === 'zh' ? 'FastAPI WebSocket 端点地址' : 'FastAPI WebSocket Endpoint'}
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={wsEndpoint}
                    onChange={(e) => setWsEndpoint(e.target.value)}
                    className="min-w-60 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-cyan-200 focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => connectWebSocket(wsEndpoint)}
                    className="flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 font-medium text-white transition hover:bg-cyan-500"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>
                      {wsStatus === 'connected'
                        ? lang === 'zh'
                          ? '重新连接'
                          : 'Reconnect'
                        : lang === 'zh'
                          ? '连接实时后端'
                          : 'Connect Live WS'}
                    </span>
                  </button>
                  {wsStatus !== 'local' && (
                    <button
                      type="button"
                      onClick={switchToLocalSolver}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-medium text-slate-200 hover:bg-slate-700"
                    >
                      {lang === 'zh' ? '切回内置求解器' : 'Use Built-in Solver'}
                    </button>
                  )}
                </div>
                {wsStatus === 'error' && (
                  <p className="mt-1.5 font-mono text-[11px] text-amber-300">
                    {lang === 'zh'
                      ? '未能连接本地 8765 端口，已无缝保持内置 60fps 确定性热场求解。可运行下方命令启动 Python 后端：'
                      : 'Backend on port 8765 unreachable; seamlessly running Built-in 60fps Deterministic Solver. Start backend with:'}
                  </p>
                )}
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="font-medium text-slate-300">
                    {lang === 'zh'
                      ? '一键启动 Python FastAPI + MQTT 遥测服务'
                      : '1-Click Start Command for Python FastAPI + MQTT Server'}
                  </span>
                  <button
                    type="button"
                    onClick={copyBackendCmd}
                    className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 font-mono text-[11px] text-cyan-300 hover:border-cyan-500/40"
                  >
                    {copiedCmd ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        <span>{lang === 'zh' ? '已复制' : 'Copied'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>{lang === 'zh' ? '复制命令' : 'Copy Command'}</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-emerald-300">
                  {BACKEND_START_CMD}
                </pre>
              </div>

              <div>
                <div className="mb-1 font-medium text-slate-300">
                  {lang === 'zh'
                    ? '实时遥测 JSON 帧检查器 (HallTelemetryFrame)'
                    : 'Live Raw JSON Frame Inspector (HallTelemetryFrame)'}
                </div>
                <pre className="max-h-60 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                  {rawFramePreview}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
