// Unified real-time state store. Each service is LIVE when reachable and falls back to an in-browser DEMO twin
// when it is stopped, so every panel keeps working. All values are SIMULATED.
import { useSyncExternalStore } from 'react'
import type {
  AckView, ApprovalView, DashboardState, LinkMode, LogEvent, MedicalAlert, MissionCommand, OpsState,
  SensorReadings, ServiceKey, SurvivorIncident, Telemetry, Vec3,
} from './types.ts'
import { DemoRuntime } from '../../../simulator/src/core/demoRuntime.ts'
import { SensorEngine } from '../../../simulator/src/core/engine.ts'
import { steer } from '../../../simulator/src/core/navigator.ts'
import { H03, SOURCES, dist2d, inWindow, sectorAt } from '../../../simulator/src/core/scenario.ts'
import { fuse } from '../../../ai-agent/src/confidence.ts'
import { RescueOpsStore } from '../../../rescue-ops/src/missionStore.ts'
import { DemoAgent } from './demoAgent.ts'
import { MedicalDemo } from './medicalDemo.ts'
import { ACTION_LABEL, buildActionCommand, gate, type ActionId, type GateContext } from './gates.ts'

const WS_QNX = import.meta.env?.VITE_QNX_WS ?? 'ws://localhost:9000'
const WS_SENSORS = import.meta.env?.VITE_SENSORS_WS ?? 'ws://localhost:9100/sensors'
const AGENT = '/api/agent'
const MEDICAL = '/api/medical'
const OPS = '/api/ops'
const SIM = '/api/sim'

async function http<T = any>(method: string, url: string, body?: unknown, timeoutMs = 1500): Promise<{ ok: boolean; status: number; body: T }> {
  try {
    const res = await fetch(url, {
      method, headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await res.text()
    let parsed: any = null
    try { parsed = text ? JSON.parse(text) : null } catch { /* not JSON */ }
    return { ok: res.ok, status: res.status, body: parsed }
  } catch {
    return { ok: false, status: 0, body: null as T }
  }
}

const initial = (): DashboardState => ({
  links: { qnx: 'OFFLINE', sensors: 'OFFLINE', agent: 'OFFLINE', medical: 'OFFLINE', ops: 'OFFLINE' },
  telemetry: null, sensors: null, trail: [], ranking: null, plan: null, approvals: [], incidents: [], alerts: [], ops: null,
  events: [], cleared: [], zoneEntered: false, aidDelivered: [], autopilot: null, lastAck: null, scanNote: '',
  hazards: { aftershock: false, commsLoss: false }, missionMs: 0,
})

type Listener = () => void

export class DashboardStore {
  #state: DashboardState = initial()
  #listeners = new Set<Listener>()
  #t0 = performance.now()
  #seq = 0
  #evSeq = 0
  #runtime = new DemoRuntime({ autoHeartbeat: true, scriptedFaults: true })
  #agent = new DemoAgent()
  #medical = new MedicalDemo(() => this.clock())
  #opsDemo = new RescueOpsStore(() => this.clock())
  #liveEngine = new SensorEngine()
  #timers: number[] = []
  #tel: WebSocket | null = null
  #ctl: WebSocket | null = null
  #sens: WebSocket | null = null
  #lastQnx = -Infinity
  #lastSens = -Infinity
  #pending = new Map<string, (a: { accepted: boolean; reason?: string }) => void>()
  #hbPausedUntil = 0
  #sector: string | null = null
  #reported = new Set<string>()
  #started = false

  // ---- react plumbing ----------------------------------------------------------------------------------------
  subscribe = (l: Listener): (() => void) => { this.#listeners.add(l); return () => this.#listeners.delete(l) }
  getState = (): DashboardState => this.#state
  #set(patch: Partial<DashboardState>): void { this.#state = { ...this.#state, ...patch }; for (const l of this.#listeners) l() }
  #link(k: ServiceKey, v: LinkMode): void {
    if (this.#state.links[k] === v) return
    this.#set({ links: { ...this.#state.links, [k]: v } })
    this.log(v === 'LIVE' ? 'success' : 'warn', 'link', `${k.toUpperCase()} ${v === 'LIVE' ? 'connected (live)' : v === 'DEMO' ? 'unavailable, using in-browser DEMO fallback' : 'offline'}`)
  }

  clock(): number { return performance.now() - this.#t0 }
  log(level: LogEvent['level'], source: string, message: string): void {
    const ev: LogEvent = { id: ++this.#evSeq, tMs: this.#state.missionMs || this.clock(), level, source, message }
    this.#set({ events: [...this.#state.events.slice(-199), ev] })
  }

  // ---- lifecycle ---------------------------------------------------------------------------------------------
  start(): void {
    if (this.#started) return
    this.#started = true
    this.#openQnx()
    this.#openSensors()
    const every = (ms: number, fn: () => void): void => { this.#timers.push(window.setInterval(fn, ms)) }
    every(50, () => this.#demoTick())
    every(200, () => this.#sensorTick())
    every(500, () => this.#heartbeat())
    every(500, () => this.#linkCheck())
    every(100, () => this.#autopilotTick())
    every(1000, () => void this.#poll())
    void this.#poll()
  }

  stop(): void {
    this.#started = false
    for (const t of this.#timers) clearInterval(t)
    this.#timers = []
    this.#tel?.close(); this.#ctl?.close(); this.#sens?.close()
  }

  // ---- QNX ---------------------------------------------------------------------------------------------------
  #openQnx(): void {
    if (!this.#started) return
    const retry = (): void => { window.setTimeout(() => this.#openQnx(), 3000) }
    try {
      const tel = new WebSocket(`${WS_QNX}/telemetry`)
      this.#tel = tel
      tel.onmessage = e => {
        try {
          const t = JSON.parse(e.data) as Telemetry
          if (t?.simulated === true && t.pose) { this.#lastQnx = performance.now(); this.#onTelemetry(t, 'live') }
        } catch { /* ignore */ }
      }
      tel.onclose = retry
      tel.onerror = () => tel.close()
      const ctl = new WebSocket(`${WS_QNX}/control`)
      this.#ctl = ctl
      ctl.onmessage = e => {
        try {
          const m = JSON.parse(e.data)
          if (typeof m?.commandId === 'string' && typeof m.accepted === 'boolean') {
            this.#pending.get(m.commandId)?.({ accepted: m.accepted, reason: m.reason })
            this.#pending.delete(m.commandId)
          }
        } catch { /* ignore */ }
      }
      ctl.onerror = () => ctl.close()
    } catch { retry() }
  }

  #qnxLive = (): boolean => this.#state.links.qnx === 'LIVE'
  #controlOpen = (): boolean => this.#ctl?.readyState === WebSocket.OPEN

  #linkCheck(): void {
    const live = performance.now() - this.#lastQnx < 2000
    if (live && !this.#qnxLive()) this.#link('qnx', 'LIVE')
    if (!live && this.#state.links.qnx !== 'DEMO') this.#link('qnx', 'DEMO')
    const sensLive = performance.now() - this.#lastSens < 2000 && live
    this.#link('sensors', sensLive ? 'LIVE' : 'DEMO')
  }

  #heartbeat(): void {
    if (!this.#qnxLive() || !this.#controlOpen() || performance.now() < this.#hbPausedUntil) return
    this.#ctl!.send(JSON.stringify({ type: 'HEARTBEAT', timestampMs: Math.round(this.#state.missionMs) }))
  }

  #demoTick(): void {
    if (this.#state.links.qnx !== 'DEMO') return
    const now = this.clock()
    this.#runtime.advance(now)
    this.#onTelemetry(this.#runtime.telemetry(now), 'demo')
  }

  #onTelemetry(t: Telemetry, src: 'live' | 'demo'): void {
    if (src === 'live') this.#liveEngine.ingestTelemetry(t, performance.now())
    const prev = this.#state.trail[this.#state.trail.length - 1]
    const moved = !prev || Math.hypot(prev[0] - t.pose.x, prev[1] - t.pose.z) > 0.3
    const hazards = {
      aftershock: inWindow(H03, t.timestampMs) && t.controller.state !== 'IDLE',
      commsLoss: t.fault === 'COMMS_LOSS',
    }
    const wasHaz = this.#state.hazards
    this.#set({
      telemetry: t, missionMs: t.timestampMs, hazards,
      trail: moved ? [...this.#state.trail.slice(-400), [t.pose.x, t.pose.z]] : this.#state.trail,
    })
    if (hazards.aftershock && !wasHaz.aftershock) this.#hazard('H-03', 'AFTERSHOCK', 'B2', 'Aftershock: instability +2 in B2 for 20 s. Agent suggests SPHERICAL transit.')
    if (hazards.commsLoss && !wasHaz.commsLoss) this.#hazard('H-04', 'COMMS_DEGRADATION', sectorAt(t.pose.x, t.pose.z) ?? 'A2', 'Comms loss: heartbeat missing, controller SAFE_STOP, sensors STALE.')
    const sector = sectorAt(t.pose.x, t.pose.z)
    if (sector && sector !== this.#sector) {
      this.#sector = sector
      void this.#opsCall(o => o.updateSectorState(sector, 'ACTIVE_SEARCH'), () => http('PATCH', `${OPS}/sectors/${sector}`, { state: 'ACTIVE_SEARCH' }), true)
    }
  }

  #hazard(id: string, type: string, sectorId: string, description: string): void {
    this.log('danger', 'hazard', `${id} ${description}`)
    if (this.#reported.has(id)) return
    this.#reported.add(id)
    const input = { hazardId: id, type, severity: 'HIGH', sectorId, description }
    // The agent raises the sector's hazard score during an aftershock and advises SPHERICAL transit.
    if (type === 'AFTERSHOCK') this.#agent.reportAftershock(sectorId, this.#state.missionMs + 20_000)
    if (type === 'AFTERSHOCK' && this.#state.links.agent === 'LIVE') void http('POST', `${AGENT}/hazards`, { hazardId: id, type, sectorId, durationMs: 20_000 })
    void this.#opsCall(o => o.reportHazard(input as any), () => http('POST', `${OPS}/hazards`, input), true)
  }

  // ---- sensors -----------------------------------------------------------------------------------------------
  #openSensors(): void {
    if (!this.#started) return
    const retry = (): void => { window.setTimeout(() => this.#openSensors(), 3000) }
    try {
      const ws = new WebSocket(WS_SENSORS)
      this.#sens = ws
      ws.onmessage = e => {
        try {
          const s = JSON.parse(e.data) as SensorReadings
          if (s?.simulated === true && s.readings) {
            this.#lastSens = performance.now()
            if (this.#qnxLive()) this.#set({ sensors: s })
          }
        } catch { /* ignore */ }
      }
      ws.onclose = retry
      ws.onerror = () => ws.close()
    } catch { retry() }
  }

  #sensorTick(): void {
    if (this.#state.links.sensors === 'LIVE') return
    const now = this.#qnxLive() ? performance.now() : this.clock()
    const engine = this.#qnxLive() ? this.#liveEngine : this.#runtime.engine
    const msg = engine.step(now)
    if (msg) this.#set({ sensors: msg })
  }

  // ---- commands ----------------------------------------------------------------------------------------------
  #id(prefix = 'ui'): string { return `${prefix}-${Date.now().toString(36)}-${++this.#seq}` }

  #base(type: MissionCommand['type'], params?: MissionCommand['params']): MissionCommand {
    return {
      schemaVersion: '1.0', simulated: true, timestampMs: Math.max(0, Math.round(this.#state.missionMs)),
      commandId: this.#id(), robotId: 'rx-01', type, origin: 'OPERATOR', ...(params ? { params } : {}),
    }
  }

  async #sendRaw(cmd: MissionCommand): Promise<{ accepted: boolean; reason?: string }> {
    if (this.#qnxLive() && this.#controlOpen()) {
      return new Promise(resolve => {
        const timer = window.setTimeout(() => { this.#pending.delete(cmd.commandId); resolve({ accepted: false, reason: 'ACK_TIMEOUT' }) }, 2000)
        this.#pending.set(cmd.commandId, a => { clearTimeout(timer); resolve(a) })
        this.#ctl!.send(JSON.stringify(cmd))
      })
    }
    if (this.#state.links.qnx === 'LIVE') return { accepted: false, reason: 'QNX_UNAVAILABLE' }
    const ack = this.#runtime.handle(cmd, this.clock())
    this.#onTelemetry(this.#runtime.telemetry(this.clock()), 'demo')
    return { accepted: ack.accepted, reason: ack.reason }
  }

  async send(type: MissionCommand['type'], params?: MissionCommand['params'], quiet = false): Promise<{ accepted: boolean; reason?: string }> {
    if (type === 'DEPLOY' && this.#state.links.qnx === 'DEMO') this.#restartDemoClock()
    const cmd = this.#base(type, params)
    const ack = await this.#sendRaw(cmd)
    this.#recordAck(cmd, ack, quiet)
    return ack
  }

  #recordAck(cmd: MissionCommand, ack: { accepted: boolean; reason?: string }, quiet = false): void {
    const view: AckView = { commandId: cmd.commandId, type: cmd.type, accepted: ack.accepted, reason: ack.reason, atMs: this.#state.missionMs }
    if (!quiet || !ack.accepted) this.#set({ lastAck: view })
    if (!quiet) this.log(ack.accepted ? 'info' : 'danger', 'qnx', `${cmd.type} ${ack.accepted ? 'accepted' : `REJECTED: ${ack.reason}`}`)
    if (ack.accepted) this.#onAccepted(cmd)
  }

  #onAccepted(cmd: MissionCommand): void {
    if (cmd.type === 'CLEAR_DEBRIS') {
      const id = cmd.params?.targetId ?? 'D-02'
      this.#set({ cleared: [...new Set([...this.#state.cleared, id])] })
      this.#liveEngine.clearObstacle(id)
      void http('POST', `${SIM}/events`, { event: 'DEBRIS_CLEARED', id })
    }
    if (cmd.type === 'ENTER_UNSTABLE_ZONE') this.#set({ zoneEntered: true })
    if (cmd.type === 'DELIVER_FIRST_AID') {
      const id = cmd.params?.targetId
      if (id) this.#set({ aidDelivered: [...new Set([...this.#state.aidDelivered, id])] })
    }
  }

  #restartDemoClock(): void {
    this.#t0 = performance.now()
    this.#runtime.reset()
    this.#set({ trail: [], hazards: { aftershock: false, commsLoss: false }, missionMs: 0 })
    this.#runtime.heartbeat(0)
  }

  deploy = (): Promise<unknown> => this.send('DEPLOY')
  stopMotion = (): Promise<unknown> => { this.#set({ autopilot: null }); return this.send('STOP') }
  setMode = (mode: 'CRAWLING' | 'ADAPTIVE' | 'SPHERICAL'): Promise<unknown> => { this.#set({ autopilot: null }); return this.send('SET_MODE', { mode }) }
  drive = async (velocity: number, turnRate: number): Promise<void> => {
    this.#set({ autopilot: null })
    await this.send('TURN', { turnRate }, true)
    await this.send('MOVE', { velocity }, true)
  }
  /** Global E-STOP. Goes straight to the controller and wins over everything. */
  estop = async (): Promise<void> => { this.#set({ autopilot: null }); await this.send('ESTOP') }
  estopReset = (): Promise<unknown> => this.send('ESTOP_RESET')

  injectCommsLoss = async (ms = 10_000): Promise<void> => {
    this.log('warn', 'fault', `Injecting H-04 comms loss for ${ms / 1000} s`)
    if (this.#qnxLive()) {
      this.#hbPausedUntil = performance.now() + ms
      if (this.#state.links.agent === 'LIVE') await http('POST', `${AGENT}/faults/comms-loss`, { durationMs: ms })
    } else {
      this.#runtime.dropLink(this.clock(), ms)
    }
  }

  resetMission = (): void => {
    if (this.#qnxLive()) { this.log('warn', 'mission', 'Reset is only available in DEMO mode. Restart the live services instead.'); return }
    this.#restartDemoClock()
    this.#agent = new DemoAgent()
    this.#medical = new MedicalDemo(() => this.clock())
    this.#opsDemo = new RescueOpsStore(() => this.clock())
    this.#reported.clear()
    this.#sector = null
    this.#liveEngine.reset()
    this.#set({ ...initial(), links: this.#state.links, events: [] })
    this.log('info', 'mission', 'Mission reset (DEMO)')
  }

  // ---- autopilot ---------------------------------------------------------------------------------------------
  goTo(label: string, target: Vec3): void { this.#set({ autopilot: { label, target } }); this.log('info', 'nav', `Navigating to ${label}`) }

  #autopilotTick(): void {
    const { autopilot, telemetry: t } = this.#state
    if (!autopilot || !t) return
    if (t.controller.state !== 'RUNNING' || t.operatingMode === 'TRANSFORMING') {
      if (t.controller.state !== 'RUNNING') { this.#set({ autopilot: null }); this.log('warn', 'nav', `Navigation cancelled: controller ${t.controller.state}`) }
      return
    }
    const limit = t.operatingMode === 'SPHERICAL' ? 0.45 : 0.8
    const s = steer(t.pose, autopilot.target, { speed: limit, arriveM: 0.4 })
    if (s.arrived) {
      void this.send('STOP', undefined, true)
      this.log('success', 'nav', `Arrived at ${autopilot.label}`)
      this.#set({ autopilot: null })
      return
    }
    void this.send('TURN', { turnRate: s.turnRate }, true)
    void this.send('MOVE', { velocity: s.velocity }, true)
  }

  // ---- scan / incidents --------------------------------------------------------------------------------------
  /** Mark a survivor signal. Needs two agreeing modalities, so a heat-only decoy is not marked. */
  async scan(): Promise<void> {
    const { telemetry: t, sensors: s } = this.#state
    const note = (m: string, level: LogEvent['level'] = 'warn'): void => { this.#set({ scanNote: m }); this.log(level, 'scan', m) }
    if (!t || !s) return note('No telemetry or sensor data yet')
    if (Object.values(s.readings).some(r => r.status === 'STALE')) return note('Sensors are STALE. Restore the link before scanning.')
    const f = fuse(s.readings)
    const src = SOURCES.map(x => ({ x, d: dist2d([t.pose.x, 0, t.pose.z], x.position) })).sort((a, b) => a.d - b.d)[0]
    if (f.survivorConfidence < 25 || src.d > 8) return note(`No clear signal here (${f.survivorConfidence}%). Move closer to a source.`)
    if (f.evidence.length < 2) return note(`Single-modality ${f.evidence.join('+') || 'weak'} signal at ${f.survivorConfidence}%. Possible decoy or occluded source. Not marked.`)
    if (src.x.kind !== 'SURVIVOR') return note('Signal matches a decoy heat source. Not marked.')
    const incidentId = `inc-${src.x.id}`
    if (this.#state.incidents.some(i => i.incidentId === incidentId)) return note(`${incidentId} is already marked.`, 'info')
    const incident: SurvivorIncident = {
      schemaVersion: '1.0', simulated: true, timestampMs: Math.max(0, Math.round(this.#state.missionMs)), incidentId,
      status: 'SIGNAL_MARKED', position: src.x.position, sectorId: sectorAt(src.x.position[0], src.x.position[2]) ?? undefined,
      confidence: f.survivorConfidence, evidence: f.evidence,
      accessNotes: src.x.id === 'survivor-1' ? 'Void under slab, 0.8 m clearance. Needs CRAWLING or ADAPTIVE.' : 'Behind loose debris D-02.',
    }
    this.#set({ incidents: [...this.#state.incidents, incident] })
    note(`SIGNAL MARKED ${incidentId} at ${f.survivorConfidence}% (${f.evidence.join('+')}). Illustrative, capped at 95%.`, 'success')
    await this.#publishIncident(incident)
  }

  async #publishIncident(inc: SurvivorIncident): Promise<void> {
    this.#agent.addIncident(inc)
    if (this.#state.links.agent === 'LIVE') {
      const r = await http('POST', `${AGENT}/incidents`, inc)
      if (!r.ok) this.log('danger', 'agent', `Incident rejected: ${JSON.stringify(r.body?.errors ?? r.body)}`)
    }
    // Services in DEMO mode do not receive the agent's forward, so feed them directly.
    // Rescue Ops needs the incident before it accepts the medical alert that queues the extraction.
    if (this.#state.links.ops !== 'LIVE') await this.#opsCall(o => o.receiveIncident(inc), () => http('POST', `${OPS}/incidents`, inc), true)
    if (this.#state.links.medical !== 'LIVE') this.#forwardAlert(this.#medical.ingest(inc))
    await this.#poll()
  }

  // ---- HITL --------------------------------------------------------------------------------------------------
  #gateCtx = (): GateContext => ({ incidents: this.#state.incidents, cleared: this.#state.cleared, zoneEntered: this.#state.zoneEntered, aidDelivered: this.#state.aidDelivered })

  async requestAction(action: ActionId): Promise<void> {
    const t = this.#state.telemetry
    const g = gate(action, t, this.#gateCtx())
    if (!g.enabled || !g.target) return this.log('warn', 'hitl', `${ACTION_LABEL[action]} blocked: ${g.reason}`)
    const cmd = buildActionCommand(action, g.target, this.#state.missionMs, this.#id())
    const reasoning = `Operator requested "${ACTION_LABEL[action]}" (${g.reason}). SIMULATED advisory: consequential action, human approval required.`
    if (this.#state.links.agent === 'LIVE') {
      const r = await http('POST', `${AGENT}/approvals`, { command: cmd, reasoning })
      if (!r.ok) this.log('danger', 'agent', `Approval request refused: ${r.body?.error ?? r.status}`)
    } else {
      try { this.#agent.request(cmd, reasoning, this.clock()) } catch (e) { this.log('danger', 'hitl', String(e)) }
    }
    this.log('warn', 'hitl', `Approval requested for ${action}`)
    await this.#poll()
  }

  async decide(approvalId: string, decision: 'APPROVED' | 'REJECTED', decidedBy: string, note?: string): Promise<void> {
    const by = decidedBy.trim() || 'operator'
    if (this.#state.links.agent === 'LIVE') {
      const r = await http<any>('PATCH', `${AGENT}/approvals/${encodeURIComponent(approvalId)}`, { decision, decidedBy: by, note })
      if (!r.ok) { this.log('danger', 'agent', `Decision refused: ${r.body?.error ?? r.status}`); return }
      const view = this.#state.approvals.find(a => a.approval.approvalId === approvalId)
      const d = r.body?.dispatch
      if (view && d?.status === 'SENT') this.#recordAck(view.command, d.ack)
      this.log(decision === 'APPROVED' ? 'success' : 'warn', 'hitl', `${approvalId} ${r.body?.approval?.decision ?? decision} by ${by}`)
    } else {
      try {
        const v = this.#agent.decide(approvalId, decision, by, this.clock(), note)
        this.log(decision === 'APPROVED' ? 'success' : 'warn', 'hitl', `${approvalId} ${v.approval.decision} by ${by}`)
        if (v.approval.decision === 'APPROVED') {
          if (this.#qnxLive() && this.#controlOpen()) this.#ctl!.send(JSON.stringify(v.approval))
          else this.#runtime.approve(v.approval)
          const cmd = { ...v.command, approvalId, timestampMs: Math.round(this.#state.missionMs) }
          const ack = await this.#sendRaw(cmd)
          this.#recordAck(cmd, ack)
        }
      } catch (e) { this.log('danger', 'hitl', String(e)) }
    }
    await this.#poll()
  }

  // ---- medical / ops -----------------------------------------------------------------------------------------
  async clinicianApprove(alertId: string, triage: MedicalAlert['triage'], clinician: string): Promise<void> {
    if (this.#state.links.medical === 'LIVE') {
      const r = await http('PATCH', `${MEDICAL}/alerts/${encodeURIComponent(alertId)}`, { triage, clinicianApproved: true, reviewedBy: clinician })
      if (!r.ok) this.log('danger', 'medical', `Clinician approval refused: ${r.status}`)
    } else {
      try { this.#forwardAlert(this.#medical.approve(alertId, triage, clinician)) } catch (e) { this.log('danger', 'medical', String(e)) }
    }
    this.log('success', 'medical', `Triage ${triage} approved by ${clinician} (SIMULATED)`)
    await this.#poll()
  }

  #forwardAlert(alert: MedicalAlert): void {
    void this.#opsCall(o => o.receiveMedicalAlert(alert), () => http('POST', `${OPS}/alerts`, alert), true)
  }

  async #opsCall(demo: (o: RescueOpsStore) => unknown, live: () => Promise<unknown>, swallow = false): Promise<void> {
    try {
      if (this.#state.links.ops === 'LIVE') await live()
      else demo(this.#opsDemo)
    } catch (e) { if (!swallow) throw e }
  }

  // ---- polling -----------------------------------------------------------------------------------------------
  async #poll(): Promise<void> {
    const [ah, mh0, oh] = await Promise.all([http('GET', `${AGENT}/health`), http('GET', `${MEDICAL}/health`), http('GET', `${OPS}/health`)])
    // The Medical contract (Stage 4) has no /health. A service that answers 404 there but serves GET /alerts is live.
    const mh = mh0.ok || mh0.status !== 404 ? mh0 : await http('GET', `${MEDICAL}/alerts`)
    this.#link('agent', ah.ok ? 'LIVE' : 'DEMO')
    this.#link('medical', mh.ok ? 'LIVE' : 'DEMO')
    this.#link('ops', oh.ok ? 'LIVE' : 'DEMO')
    const t = this.#state.telemetry
    const patch: Partial<DashboardState> = {}
    if (ah.ok) {
      const [r, p, a, i] = await Promise.all([http('GET', `${AGENT}/ranking`), http('GET', `${AGENT}/plan`), http('GET', `${AGENT}/approvals`), http('GET', `${AGENT}/incidents`)])
      if (r.ok) patch.ranking = { ranked: r.body.ranked, excluded: r.body.excluded }
      if (p.ok) patch.plan = p.body.plan
      if (a.ok) patch.approvals = a.body.approvals as ApprovalView[]
      if (i.ok) patch.incidents = mergeIncidents(this.#state.incidents, i.body.incidents)
    } else {
      this.#agent.note(t, this.#state.sensors)
      patch.ranking = this.#agent.ranking(t, this.#state.missionMs)
      patch.plan = this.#agent.plan(t, this.#state.missionMs)
      patch.approvals = this.#agent.approvals()
    }
    if (mh.ok) {
      const a = await http('GET', `${MEDICAL}/alerts`)
      if (a.ok) patch.alerts = (Array.isArray(a.body) ? a.body : a.body?.alerts ?? []) as MedicalAlert[]
    } else patch.alerts = this.#medical.alerts()
    if (oh.ok) {
      const o = await http<OpsState>('GET', `${OPS}/state`)
      if (o.ok) patch.ops = o.body
    } else patch.ops = this.#opsDemo.getState()
    this.#set(patch)
  }
}

function mergeIncidents(local: SurvivorIncident[], remote: SurvivorIncident[]): SurvivorIncident[] {
  const map = new Map(local.map(i => [i.incidentId, i]))
  for (const r of remote) map.set(r.incidentId, r)
  return [...map.values()]
}

export const store = new DashboardStore()
export function useDashboard(): DashboardState {
  return useSyncExternalStore(store.subscribe, store.getState)
}
