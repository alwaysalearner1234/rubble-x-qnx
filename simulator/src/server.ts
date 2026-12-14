// Simulator service: ws://localhost:9100/sensors at 5 Hz, driven by QNX telemetry from ws://localhost:9000/telemetry.
// Run `npm run start:sim` against QEMU, or `npm run start:sim:standalone` to also start a local controller twin on 9000.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { pathToFileURL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'
import { SensorEngine } from './core/engine.ts'
import { DemoRuntime } from './core/demoRuntime.ts'
import { startControllerBridge, type Bridge } from './controllerBridge.ts'
import { validateSensorReadings, validateTelemetry } from './schemaValidate.ts'

export interface SimulatorOptions {
  port: number
  /** Base URL of the QNX controller, e.g. ws://localhost:9000. */
  qnxUrl: string
  hz?: number
  now?: () => number
  noise?: number
  /** Called with each emitted message. Used by tests. */
  onEmit?: (msg: unknown) => void
  /** Called when the controller link opens or closes. */
  onLink?: (connected: boolean) => void
  reconnectMs?: number
  /** Extra handler for POST /reset when running standalone. */
  onReset?: () => void
}

export interface Simulator {
  port: number
  engine: SensorEngine
  /** Emit one message now (tests). */
  emit(): void
  linkConnected(): boolean
  close(): Promise<void>
}

async function readJson(req: IncomingMessage): Promise<any> {
  let raw = ''
  for await (const chunk of req) { raw += chunk; if (raw.length > 16_384) throw new Error('body too large') }
  return raw ? JSON.parse(raw) : {}
}

export async function startSimulator(opts: SimulatorOptions): Promise<Simulator> {
  const now = opts.now ?? Date.now
  const engine = new SensorEngine({ noise: opts.noise })
  let connected = false
  let closed = false
  let ws: WebSocket | null = null
  let retry: NodeJS.Timeout | undefined

  const connect = (): void => {
    if (closed) return
    ws = new WebSocket(`${opts.qnxUrl}/telemetry`)
    ws.on('open', () => { connected = true; opts.onLink?.(true) })
    ws.on('message', raw => {
      try {
        const v = validateTelemetry(JSON.parse(raw.toString()))
        if (v.ok) engine.ingestTelemetry(v.value, now())
      } catch { /* ignore malformed frames */ }
    })
    ws.on('error', () => { /* handled by close */ })
    ws.on('close', () => {
      if (connected) opts.onLink?.(false)
      connected = false
      if (!closed) retry = setTimeout(connect, opts.reconnectMs ?? 1000)
    })
  }

  const http: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (code: number, body: unknown): void => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    try {
      const path = new URL(req.url ?? '/', 'http://x').pathname
      if (req.method === 'GET' && path === '/health') {
        return send(200, { ok: true, simulated: true, service: 'simulator', qnxLink: connected, stale: engine.isStale(now()), cleared: engine.clearedObstacles() })
      }
      if (req.method === 'POST' && path === '/events') {
        const b = await readJson(req)
        if (b?.event === 'DEBRIS_CLEARED' && typeof b.id === 'string') { engine.clearObstacle(b.id); return send(200, { ok: true }) }
        return send(400, { error: 'unknown event' })
      }
      if (req.method === 'POST' && path === '/reset' && opts.onReset) { opts.onReset(); engine.reset(); return send(200, { ok: true }) }
      send(404, { error: 'not found' })
    } catch (e) { send(400, { error: e instanceof Error ? e.message : 'bad request' }) }
  })
  const sensors = new WebSocketServer({ noServer: true })
  http.on('upgrade', (req, socket, head) => {
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/sensors') { socket.destroy(); return }
    sensors.handleUpgrade(req, socket, head, c => sensors.emit('connection', c, req))
  })

  const emit = (): void => {
    const msg = engine.step(now())
    if (!msg) return
    // Never publish something that violates the contract.
    const v = validateSensorReadings(msg)
    if (!v.ok) { console.error('sensor_readings failed schema validation', v.errors); return }
    const text = JSON.stringify(msg)
    for (const c of sensors.clients) if (c.readyState === WebSocket.OPEN) c.send(text)
    opts.onEmit?.(msg)
  }
  const timer = setInterval(emit, 1000 / (opts.hz ?? 5))

  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(opts.port, resolve) })
  connect()
  const addr = http.address()
  return {
    port: typeof addr === 'object' && addr ? addr.port : opts.port,
    engine, emit,
    linkConnected: () => connected,
    close: () => new Promise<void>(resolve => {
      closed = true
      clearInterval(timer); clearTimeout(retry)
      ws?.terminate()
      for (const c of sensors.clients) c.terminate()
      http.close(() => resolve())
    }),
  }
}

// CLI
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const flag = (n: string): string | undefined => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined }
  const standalone = args.includes('--standalone')
  const qnxPort = Number(flag('--qnx-port') ?? 9000)
  const qnxUrl = flag('--qnx') ?? `ws://localhost:${qnxPort}`
  const port = Number(flag('--port') ?? process.env.SIM_PORT ?? 9100)
  let bridge: Bridge | undefined
  let runtime: DemoRuntime | undefined
  let start = Date.now()
  let sim: Simulator | undefined
  if (standalone) {
    runtime = new DemoRuntime()
    bridge = await startControllerBridge({
      port: qnxPort, runtime, clock: () => Date.now() - start,
      onAccepted: cmd => { if (cmd.type === 'CLEAR_DEBRIS') sim?.engine.clearObstacle(cmd.params?.targetId ?? 'D-02') },
    })
    console.log(`[standalone] local controller twin on ws://localhost:${bridge.port}/control and /telemetry (SIMULATED, not the QNX controller)`)
  }
  sim = await startSimulator({
    port, qnxUrl,
    onLink: c => console.log(`QNX telemetry link ${c ? 'connected' : 'lost'} (${qnxUrl}/telemetry)`),
    onReset: runtime ? () => { runtime!.reset(); start = Date.now() } : undefined,
  })
  console.log(`RUBBLE-X simulator on ws://localhost:${sim.port}/sensors at 5 Hz (SIMULATED)`)
  const stop = async (): Promise<void> => { await sim.close(); await bridge?.close(); process.exit(0) }
  process.on('SIGINT', stop); process.on('SIGTERM', stop)
}
