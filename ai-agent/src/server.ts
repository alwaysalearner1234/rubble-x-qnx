// AI agent service on port 9200 (docs/api-contracts.md).
//   GET  /health /ranking /plan /audit-log /incidents /approvals
//   POST /incidents   survivor_incident, or { camera, sensors } snapshots. Marked survivors go to Medical 9300 and Rescue Ops 9400
//   POST /approvals   { command, reasoning } -> PENDING hitl_approval for a consequential command
//   PATCH /approvals/:id  { decision: APPROVED | REJECTED, decidedBy, note? }
//   POST /commands    { command, reasoning? } safe commands go to QNX now, consequential ones are held for a human
//   POST /hazards     { hazardId, type, sectorId, durationMs? } operator hazard report (H-03 aftershock -> SPHERICAL advice)
//   POST /faults/comms-loss  { durationMs } demo fault injection (H-04): pauses agent heartbeats
//   WS   /events      live incident, approval and command events
// Advisory only: the QNX controller validates everything again. All values are SIMULATED.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { pathToFileURL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'
import type { HitlApproval, MissionCommand, OperatingMode, SensorReadings, SurvivorIncident } from '../../schemas/ts/index.ts'
import { RescueAgent } from './agent.ts'
import { AuditLog, verifyChain } from './auditLog.ts'
import { createCameraIncidents } from './camera.ts'
import { fuse } from './confidence.ts'
import { isConsequential } from './hitl.ts'
import { validateMissionCommand, validateSurvivorIncident } from './ingestion.ts'
import { analyzeSensorReadings } from './pipeline.ts'
import { buildPlan, type MissionPlan } from './planner.ts'
import { LocalQnxClient, WsQnxClient, type QnxLink } from './qnxClient.ts'
import { PRIOR_SURVEY } from './survey.ts'
import { bound, rankZones, type SectorState, type ZoneInput } from './zones.ts'
import { ACTION_RANGE_M, SECTORS, dist2d, sectorAt, sectorCenter } from '../../simulator/src/core/scenario.ts'
import { DemoRuntime } from '../../simulator/src/core/demoRuntime.ts'

export interface AgentServerOptions {
  port: number
  qnx: QnxLink
  now?: () => number
  medicalUrl?: string
  opsUrl?: string
  /** Simulator base URL. Used for DEBRIS_CLEARED events and, if `subscribeSensors`, the sensor stream. */
  simUrl?: string
  subscribeSensors?: boolean
  fetchImpl?: typeof fetch
  actionRangeM?: number
  approvalTtlMs?: number
  auditFile?: string
  forwardTimeoutMs?: number
  /** Start the QNX link (heartbeat timer) on listen. Tests with a fake clock pass false. */
  startLink?: boolean
}

export interface AgentServer {
  port: number
  agent: RescueAgent
  close(): Promise<void>
}

type Forward = { ok: boolean; status?: number; error?: string }
interface ApprovalRecord { approval: HitlApproval; command: MissionCommand }

const MAX_BODY = 256 * 1024
const MARKED: ReadonlySet<SurvivorIncident['status']> = new Set(['SIGNAL_MARKED', 'CONFIRMED', 'EXTRACTION_QUEUED', 'EXTRACTED'])
const RANGE_GATED = new Set<MissionCommand['type']>(['DELIVER_FIRST_AID', 'CLEAR_DEBRIS'])

class HttpError extends Error {
  status: number
  extra: Record<string, unknown>
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

async function readBody(req: IncomingMessage): Promise<any> {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > MAX_BODY) throw new HttpError(413, 'request body too large')
  }
  if (!raw) return {}
  try { return JSON.parse(raw) } catch { throw new HttpError(400, 'invalid JSON') }
}

export async function startAgentServer(opts: AgentServerOptions): Promise<AgentServer> {
  const t0 = Date.now()
  const now = opts.now ?? ((): number => Date.now() - t0)
  const qnx = opts.qnx
  const medicalUrl = opts.medicalUrl ?? 'http://localhost:9300'
  const opsUrl = opts.opsUrl ?? 'http://localhost:9400'
  const doFetch = opts.fetchImpl ?? fetch
  const range = opts.actionRangeM ?? ACTION_RANGE_M
  const log = new AuditLog(opts.auditFile)
  const agent = new RescueAgent(qnx, now, log, opts.approvalTtlMs)

  const approvals = new Map<string, ApprovalRecord>()
  const incidents = new Map<string, SurvivorIncident>()
  const live = new Map<string, SensorReadings['readings']>()
  const sectorState = new Map<string, SectorState>(SECTORS.map(s => [s.id, s.initialState]))
  let latestSensors: SensorReadings | null = null
  let planSeq = 0
  let planKey = ''

  const wss = new WebSocketServer({ noServer: true })
  const broadcast = (type: string, data: unknown): void => {
    const text = JSON.stringify({ type, timestampMs: now(), simulated: true, data })
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(text)
  }

  // ---- helpers ----------------------------------------------------------------------------------------------
  const pose = (): { x: number; z: number } => {
    const t = qnx.latestTelemetry()
    return t ? { x: t.pose.x, z: t.pose.z } : { x: 0, z: 0 }
  }

  function noteReadings(s: SensorReadings): void {
    latestSensors = s
    const t = qnx.latestTelemetry()
    // Only a deployed robot scans. Stale readings carry no new evidence.
    if (!t || t.controller.state !== 'RUNNING') return
    if (Object.values(s.readings).some(r => r.status === 'STALE')) return
    const sector = sectorAt(t.pose.x, t.pose.z)
    if (!sector) return
    // Keep the strongest evidence seen in the sector, so a weak reading at its edge does not erase it.
    const prev = live.get(sector)
    if (!prev || fuse(s.readings).survivorConfidence >= fuse(prev).survivorConfidence) live.set(sector, s.readings)
    if (sectorState.get(sector) === 'UNSEARCHED') sectorState.set(sector, 'ACTIVE_SEARCH')
  }

  function zones(): ZoneInput[] {
    const p = pose()
    return SECTORS.map(s => {
      const c = sectorCenter(s.id)
      return {
        id: s.id, state: sectorState.get(s.id) ?? s.initialState, center: c,
        readings: live.get(s.id) ?? PRIOR_SURVEY[s.id],
        distanceM: dist2d([p.x, 0, p.z], c),
      }
    })
  }

  // Operator-reported hazards (e.g. H-03 aftershock). An active aftershock lifts the sector's hazard confidence to at
  // least AFTERSHOCK_HAZARD_PCT, so the planner suggests SPHERICAL transit and gates ENTER_UNSTABLE_ZONE. Still <= 95.
  const AFTERSHOCK_HAZARD_PCT = 60
  const hazards = new Map<string, { hazardId: string; type: string; sectorId: string; untilMs: number }>()

  function currentRanking(): ReturnType<typeof rankZones> {
    const r = rankZones(zones())
    const t = now()
    const shaken = new Set([...hazards.values()].filter(h => h.type === 'AFTERSHOCK' && h.untilMs > t).map(h => h.sectorId))
    if (shaken.size === 0) return r
    const ranked = r.ranked.map(z => {
      if (!shaken.has(z.id) || z.hazardConfidence >= AFTERSHOCK_HAZARD_PCT) return z
      const hazardConfidence = bound(AFTERSHOCK_HAZARD_PCT)
      const priority = Math.round((z.priority - 0.25 * (hazardConfidence - z.hazardConfidence)) * 10) / 10
      return { ...z, hazardConfidence, priority }
    })
    ranked.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
    return { ranked, excluded: r.excluded }
  }

  function plan(): MissionPlan | null {
    const ranking = currentRanking()
    const top = ranking.ranked[0]
    const mode: OperatingMode = qnx.latestTelemetry()?.operatingMode ?? 'CRAWLING'
    const key = `${top?.id}|${mode}`
    if (key !== planKey) { planKey = key; planSeq++ }
    return buildPlan(ranking, qnx.latestTelemetry()?.robotId ?? 'rx-01', mode, now(), Math.max(1, planSeq))
  }

  async function forward(base: string, path: string, body: unknown, method = 'POST'): Promise<Forward> {
    try {
      const res = await doFetch(`${base}${path}`, {
        method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.forwardTimeoutMs ?? 1500),
      })
      return { ok: res.ok, status: res.status }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'unreachable' }
    }
  }

  function rangeProblem(cmd: MissionCommand): { status: number; error: string; distanceM?: number } | null {
    if (!RANGE_GATED.has(cmd.type)) return null
    const target = cmd.params?.target
    if (!target) return { status: 400, error: 'TARGET_REQUIRED' }
    const t = qnx.latestTelemetry()
    if (!t) return { status: 409, error: 'NO_TELEMETRY' }
    const distanceM = dist2d([t.pose.x, 0, t.pose.z], target)
    return distanceM > range ? { status: 422, error: 'OUT_OF_RANGE', distanceM: Math.round(distanceM * 100) / 100 } : null
  }

  function parseCommand(body: any): MissionCommand {
    const v = validateMissionCommand(body?.command)
    if (!v.ok) throw new HttpError(400, 'invalid mission_command', { errors: v.errors })
    return v.value
  }

  async function ingestIncident(inc: SurvivorIncident): Promise<{ incident: SurvivorIncident; forwarded?: { medical: Forward; rescueOps: Forward } }> {
    const prev = incidents.get(inc.incidentId)
    incidents.set(inc.incidentId, inc)
    log.append('AI_REASONING', { event: 'INCIDENT_INGESTED', incidentId: inc.incidentId, status: inc.status, confidence: inc.confidence }, now())
    broadcast('incident', inc)
    if (!MARKED.has(inc.status) || prev?.status === inc.status) return { incident: inc }
    // Rescue Ops creates an incident once and takes later status changes as PATCH /incidents/{id}.
    const toOps = prev && MARKED.has(prev.status)
      ? forward(opsUrl, `/incidents/${encodeURIComponent(inc.incidentId)}`, { status: inc.status }, 'PATCH')
      : forward(opsUrl, '/incidents', inc)
    const [medical, rescueOps] = await Promise.all([forward(medicalUrl, '/incidents', inc), toOps])
    return { incident: inc, forwarded: { medical, rescueOps } }
  }

  async function dispatchCommand(cmd: MissionCommand, reasoning: string, mustBeConsequential: boolean): Promise<{ status: number; body: unknown }> {
    if (mustBeConsequential && !isConsequential(cmd.type)) {
      throw new HttpError(400, `${cmd.type} does not need approval. Send it with POST /commands`)
    }
    const problem = rangeProblem(cmd)
    if (problem) throw new HttpError(problem.status, problem.error, problem.distanceM !== undefined ? { distanceM: problem.distanceM, maxM: range } : {})
    const result = await agent.dispatch(cmd, reasoning || `Operator request: ${cmd.type}`)
    if (result.status === 'AWAITING_APPROVAL') {
      approvals.set(result.approval.approvalId, { approval: result.approval, command: cmd })
      broadcast('approval', result.approval)
      return { status: 201, body: { status: result.status, approval: result.approval } }
    }
    broadcast('command', { commandId: cmd.commandId, type: cmd.type, result })
    return { status: 200, body: result }
  }

  async function decide(id: string, body: any): Promise<{ status: number; body: unknown }> {
    const rec = approvals.get(id)
    if (!rec) throw new HttpError(404, `unknown approval ${id}`)
    if (body?.decision !== 'APPROVED' && body?.decision !== 'REJECTED') throw new HttpError(400, 'decision must be APPROVED or REJECTED')
    if (typeof body.decidedBy !== 'string' || !body.decidedBy.trim()) throw new HttpError(400, 'decidedBy is required')
    if (rec.approval.decision !== 'PENDING') throw new HttpError(409, `approval ${id} is already ${rec.approval.decision}`)
    if (body.decision === 'APPROVED') {
      const problem = rangeProblem(rec.command)
      if (problem) throw new HttpError(problem.status, problem.error, problem.distanceM !== undefined ? { distanceM: problem.distanceM, maxM: range } : {})
    }
    const note = typeof body.note === 'string' ? body.note : undefined
    const result = await agent.resolve(id, body.decision, body.decidedBy, note)
    const approval = agent.gate.get(id)!
    approvals.set(id, { approval, command: rec.command })
    broadcast('approval', approval)
    if (result.status === 'SENT' && result.ack.accepted && rec.command.type === 'CLEAR_DEBRIS' && opts.simUrl) {
      void forward(opts.simUrl, '/events', { event: 'DEBRIS_CLEARED', id: rec.command.params?.targetId ?? 'D-02' })
    }
    broadcast('command', { commandId: rec.command.commandId, type: rec.command.type, result })
    return { status: 200, body: { approval, dispatch: result } }
  }

  // ---- HTTP -------------------------------------------------------------------------------------------------
  const http: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
        'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
        'access-control-allow-headers': 'content-type',
      })
      res.end(JSON.stringify(body))
    }
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const method = req.method ?? 'GET'
      const path = url.pathname
      if (method === 'OPTIONS') return send(204, {})
      if (method === 'GET' && path === '/health') {
        const t = qnx.latestTelemetry()
        return send(200, {
          ok: true, simulated: true, service: 'ai-agent',
          qnx: { connected: qnx.connected(), controllerState: t?.controller.state ?? null, heartbeatsSent: qnx.heartbeatsSent() },
          auditChainValid: verifyChain(log.entries()),
        })
      }
      if (method === 'GET' && path === '/ranking') {
        return send(200, { simulated: true, timestampMs: now(), maxConfidence: 95, ...currentRanking() })
      }
      if (method === 'GET' && path === '/plan') return send(200, { simulated: true, timestampMs: now(), plan: plan() })
      if (method === 'GET' && path === '/audit-log') {
        const entries = log.entries()
        return send(200, { simulated: true, chainValid: verifyChain(entries), count: entries.length, entries })
      }
      if (method === 'GET' && path === '/incidents') return send(200, { simulated: true, incidents: [...incidents.values()] })
      if (method === 'GET' && path === '/approvals') {
        const list = [...approvals.values()]
        const pending = url.searchParams.get('status') === 'pending'
        return send(200, { simulated: true, approvals: pending ? list.filter(r => r.approval.decision === 'PENDING') : list })
      }
      if (method === 'POST' && path === '/incidents') {
        const body = await readBody(req)
        const out: { incidents: SurvivorIncident[]; forwarded: Record<string, unknown>; fusion?: unknown } = { incidents: [], forwarded: {} }
        const mark = (r: Awaited<ReturnType<typeof ingestIncident>>): void => {
          out.incidents.push(r.incident)
          if (r.forwarded) out.forwarded[r.incident.incidentId] = r.forwarded
        }
        if (body && typeof body === 'object' && 'incidentId' in body) {
          const v = validateSurvivorIncident(body)
          if (!v.ok) return send(400, { error: 'invalid survivor_incident', errors: v.errors })
          mark(await ingestIncident(v.value))
          return send(201, out)
        }
        if (!body || (body.camera === undefined && body.sensors === undefined)) {
          return send(400, { error: 'expected a survivor_incident or { camera, sensors }' })
        }
        if (body.sensors !== undefined) {
          const a = analyzeSensorReadings(body.sensors)
          if (!a.ok) return send(400, { error: 'invalid sensor_readings', errors: a.errors })
          noteReadings(a.sensorReadings)
          out.fusion = a.fusion
        }
        if (body.camera !== undefined) {
          const c = createCameraIncidents(body.camera)
          if (!c.ok) return send(400, { error: 'invalid camera snapshot', errors: c.errors })
          for (const inc of c.incidents) mark(await ingestIncident(inc))
        }
        return send(201, out)
      }
      if (method === 'POST' && path === '/approvals') {
        const body = await readBody(req)
        const r = await dispatchCommand(parseCommand(body), String(body.reasoning ?? ''), true)
        // A held command returns the PENDING hitl_approval itself.
        return send(r.status, (r.body as { approval?: HitlApproval }).approval ?? r.body)
      }
      if (method === 'PATCH' && path.startsWith('/approvals/')) {
        const r = await decide(decodeURIComponent(path.slice('/approvals/'.length)), await readBody(req))
        return send(r.status, r.body)
      }
      if (method === 'POST' && path === '/commands') {
        const body = await readBody(req)
        const r = await dispatchCommand(parseCommand(body), String(body.reasoning ?? ''), false)
        return send(r.status, r.body)
      }
      if (method === 'POST' && path === '/hazards') {
        const b = await readBody(req)
        if (typeof b?.hazardId !== 'string' || !b.hazardId.trim()) throw new HttpError(400, 'hazardId is required')
        if (typeof b.type !== 'string' || typeof b.sectorId !== 'string' || !SECTORS.some(s => s.id === b.sectorId)) {
          throw new HttpError(400, 'type and a known sectorId are required')
        }
        const ms = b.durationMs === undefined ? 20_000 : Number(b.durationMs)
        if (!Number.isFinite(ms) || ms <= 0 || ms > 600_000) throw new HttpError(400, 'durationMs must be 1..600000')
        const h = { hazardId: b.hazardId, type: b.type, sectorId: b.sectorId, untilMs: now() + ms }
        hazards.set(h.hazardId, h)
        log.append('AI_REASONING', { event: 'HAZARD_REPORTED', ...h }, now())
        broadcast('hazard', h)
        return send(201, { simulated: true, hazard: h, plan: plan() })
      }
      if (method === 'POST' && path === '/faults/comms-loss') {
        const body = await readBody(req)
        const ms = Number(body.durationMs ?? 10_000)
        if (!Number.isFinite(ms) || ms <= 0 || ms > 60_000) throw new HttpError(400, 'durationMs must be 1..60000')
        qnx.pauseHeartbeat(ms)
        return send(200, { ok: true, pausedMs: ms })
      }
      send(404, { error: 'not found' })
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message, ...e.extra })
      send(500, { error: e instanceof Error ? e.message : 'internal error' })
    }
  })
  http.on('upgrade', (req, socket, head) => {
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/events') { socket.destroy(); return }
    wss.handleUpgrade(req, socket, head, ws => {
      ws.send(JSON.stringify({ type: 'snapshot', timestampMs: now(), simulated: true, data: { incidents: [...incidents.values()], approvals: [...approvals.values()] } }))
    })
  })

  // Optional live subscription to the simulator's sensor stream.
  let simWs: WebSocket | null = null
  let simRetry: NodeJS.Timeout | undefined
  let closed = false
  const openSim = (): void => {
    if (closed || !opts.simUrl) return
    simWs = new WebSocket(`${opts.simUrl.replace(/^http/, 'ws')}/sensors`)
    simWs.on('message', raw => {
      try { const a = analyzeSensorReadings(JSON.parse(raw.toString())); if (a.ok) noteReadings(a.sensorReadings) } catch { /* ignore */ }
    })
    simWs.on('error', () => { /* close follows */ })
    simWs.on('close', () => { if (!closed) simRetry = setTimeout(openSim, 1000) })
  }
  if (opts.subscribeSensors) openSim()
  if (opts.startLink !== false) qnx.start()

  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(opts.port, resolve) })
  const addr = http.address()
  return {
    port: typeof addr === 'object' && addr ? addr.port : opts.port,
    agent,
    close: async () => {
      closed = true
      clearTimeout(simRetry)
      simWs?.terminate()
      await qnx.stop()
      for (const c of wss.clients) c.terminate()
      await new Promise<void>(resolve => http.close(() => resolve()))
    },
  }
}

// CLI: node ai-agent/src/server.ts [--local]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const port = Number(process.env.AGENT_PORT ?? 9200)
  const simUrl = process.env.SIM_URL ?? 'http://localhost:9100'
  const t0 = Date.now()
  const clock = (): number => Date.now() - t0
  let qnx: QnxLink
  if (args.includes('--local')) {
    // Offline fallback: no QEMU and no simulator process. A local controller twin runs inside this process.
    qnx = new LocalQnxClient({ runtime: new DemoRuntime({ autoHeartbeat: false, scriptedFaults: false }), clock })
    console.log('[local] using the in-process controller twin (SIMULATED, not the QNX controller)')
  } else {
    qnx = new WsQnxClient({ baseUrl: process.env.QNX_URL ?? 'ws://localhost:9000', now: clock })
  }
  const s = await startAgentServer({
    port, qnx, now: clock, simUrl, subscribeSensors: !args.includes('--local'),
    medicalUrl: process.env.MEDICAL_URL, opsUrl: process.env.OPS_URL,
  })
  console.log(`RUBBLE-X AI agent on http://localhost:${s.port} (SIMULATED). Events: ws://localhost:${s.port}/events`)
  const stop = async (): Promise<void> => { await s.close(); process.exit(0) }
  process.on('SIGINT', stop); process.on('SIGTERM', stop)
}
