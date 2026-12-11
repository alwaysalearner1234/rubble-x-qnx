// WebSocket bridge around the local controller twin: ws://host:9000/control and /telemetry.
// Only used with `--standalone`. On the real system Charan's QNX bridge serves these endpoints instead.
import { createServer, type Server } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import type { MissionCommand } from '../../schemas/ts/index.ts'
import type { DemoRuntime } from './core/demoRuntime.ts'
import { validateHitlApproval, validateMissionCommand } from './schemaValidate.ts'

export interface BridgeOptions {
  port: number
  runtime: DemoRuntime
  /** ms since mission start. */
  clock: () => number
  tickHz?: number
  telemetryHz?: number
  /** Called after the controller accepts a command. */
  onAccepted?: (cmd: MissionCommand) => void
}

export interface Bridge { port: number; close(): Promise<void> }

export async function startControllerBridge(opts: BridgeOptions): Promise<Bridge> {
  const { runtime, clock } = opts
  const http: Server = createServer((req, res) => {
    if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true,"simulated":true,"service":"local-controller"}'); return }
    res.writeHead(404); res.end()
  })
  const control = new WebSocketServer({ noServer: true })
  const telemetry = new WebSocketServer({ noServer: true })
  http.on('upgrade', (req, socket, head) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    const wss = path === '/control' ? control : path === '/telemetry' ? telemetry : null
    if (!wss) { socket.destroy(); return }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
  })

  control.on('connection', (ws: WebSocket) => {
    ws.on('message', raw => {
      let msg: any
      try { msg = JSON.parse(raw.toString()) } catch { ws.send(JSON.stringify({ commandId: '', accepted: false, reason: 'MALFORMED' })); return }
      const now = clock()
      if (msg?.type === 'HEARTBEAT') { runtime.heartbeat(now); return }
      if (msg && typeof msg === 'object' && 'decision' in msg && 'approvalId' in msg) {
        const v = validateHitlApproval(msg)
        if (v.ok) runtime.approve(v.value)
        ws.send(JSON.stringify({ approvalId: msg.approvalId, recorded: v.ok }))
        return
      }
      const v = validateMissionCommand(msg)
      if (!v.ok) { ws.send(JSON.stringify({ commandId: typeof msg?.commandId === 'string' ? msg.commandId : '', accepted: false, reason: 'MALFORMED' })); return }
      const ack = runtime.handle(v.value, now)
      if (ack.accepted) opts.onAccepted?.(v.value)
      ws.send(JSON.stringify(ack))
    })
  })

  const tick = setInterval(() => runtime.advance(clock()), 1000 / (opts.tickHz ?? 20))
  const tel = setInterval(() => {
    const t = JSON.stringify(runtime.telemetry(clock()))
    for (const c of telemetry.clients) if (c.readyState === c.OPEN) c.send(t)
  }, 1000 / (opts.telemetryHz ?? 10))

  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(opts.port, resolve) })
  const addr = http.address()
  const port = typeof addr === 'object' && addr ? addr.port : opts.port
  return {
    port,
    close: () => new Promise<void>(resolve => {
      clearInterval(tick); clearInterval(tel)
      for (const c of [...control.clients, ...telemetry.clients]) c.terminate()
      http.close(() => resolve())
    }),
  }
}
