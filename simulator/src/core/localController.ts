// Local TypeScript twin of qnx-controller/ (C++17). Used only for `--standalone` runs, demo mode and tests when
// QEMU is not running. It mirrors the C++ rules (E-STOP latch, watchdog, bounds, approvals) but it is NOT the safety
// authority. On the real system the QNX controller on ws://localhost:9000 stays in charge.
import type {
  CommandType, ControllerState, HitlApproval, MissionCommand, OperatingMode, Telemetry,
} from '../../../schemas/ts/index.ts'
import { ROBOT_ID } from './scenario.ts'

export type RejectReason =
  | 'MALFORMED' | 'ESTOP_LATCHED' | 'SAFE_STOP_ACTIVE' | 'VELOCITY_OUT_OF_BOUNDS' | 'POSE_OUT_OF_BOUNDS'
  | 'NOT_DEPLOYED' | 'APPROVAL_MISSING' | 'APPROVAL_NOT_GRANTED' | 'MODE_NOT_ALLOWED' | 'NOT_AUTHORIZED' | 'HEARTBEAT_STALE'

export interface Ack { commandId: string; accepted: boolean; reason?: RejectReason }

export interface ControllerConfig {
  robotId: string
  maxVelocity: number
  maxVelocitySpherical: number
  maxTurnRate: number
  min: [number, number, number]
  max: [number, number, number]
  watchdogTimeoutMs: number
  transformRatePctPerSec: number
}

export const DEFAULT_CONFIG: ControllerConfig = {
  robotId: ROBOT_ID, maxVelocity: 1.0, maxVelocitySpherical: 0.5, maxTurnRate: 1.0,
  min: [-30, 0, -30], max: [30, 5, 30], watchdogTimeoutMs: 2000, transformRatePctPerSec: 25,
}

const KIND_FOR: Partial<Record<CommandType, HitlApproval['kind']>> = {
  ENTER_UNSTABLE_ZONE: 'ENTER_UNSTABLE_ZONE', DELIVER_FIRST_AID: 'FIRST_AID_DELIVERY', CLEAR_DEBRIS: 'DEBRIS_CLEARANCE',
}
const isHexapod = (m: OperatingMode): boolean => m === 'CRAWLING' || m === 'ADAPTIVE'
const finite = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v)

interface StoredApproval { commandId: string; kind: HitlApproval['kind']; decision: HitlApproval['decision'] }

export class LocalController {
  readonly cfg: ControllerConfig
  #pose = { x: 0, y: 0, z: 0, heading: 0 }
  #mode: OperatingMode = 'CRAWLING'
  #transformTarget: OperatingMode = 'CRAWLING'
  #progress = 0
  #velocity = 0
  #turnRate = 0
  #state: ControllerState = 'IDLE'
  #deployed = false
  #estop = false
  #everHeartbeat = false
  #lastHeartbeat = 0
  #lastTick = -1
  #lastReject: RejectReason | '' = ''
  #fault: 'NONE' | 'COMMS_LOSS' = 'NONE'
  #battery = 100
  #approvals = new Map<string, StoredApproval>()

  constructor(cfg: Partial<ControllerConfig> = {}) { this.cfg = { ...DEFAULT_CONFIG, ...cfg } }

  heartbeat(nowMs: number): void { this.#everHeartbeat = true; this.#lastHeartbeat = nowMs }

  /** Register an operator decision. Decided approvals are final. */
  onApproval(a: HitlApproval): void {
    if (!a.approvalId) return
    const cur = this.#approvals.get(a.approvalId)
    if (cur && cur.decision !== 'PENDING') return
    this.#approvals.set(a.approvalId, { commandId: a.commandId, kind: a.kind, decision: a.decision })
  }

  #fresh(nowMs: number): boolean { return this.#everHeartbeat && nowMs - this.#lastHeartbeat <= this.cfg.watchdogTimeoutMs }
  #limit(): number { return this.#mode === 'SPHERICAL' ? this.cfg.maxVelocitySpherical : this.cfg.maxVelocity }
  #inBounds(x: number, y: number, z: number): boolean {
    const { min, max } = this.cfg
    return [x, y, z].every(finite) && x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1] && z >= min[2] && z <= max[2]
  }
  #halt(): void { this.#velocity = 0; this.#turnRate = 0 }
  #reject(c: Pick<MissionCommand, 'commandId'>, reason: RejectReason): Ack {
    this.#lastReject = reason
    return { commandId: c.commandId, accepted: false, reason }
  }
  #accept(c: Pick<MissionCommand, 'commandId'>): Ack { return { commandId: c.commandId, accepted: true } }

  handle(c: MissionCommand, nowMs: number): Ack {
    const p = c.params ?? {}
    if (!c.commandId || c.robotId !== this.cfg.robotId || (p.velocity !== undefined && !finite(p.velocity)) ||
        (p.turnRate !== undefined && !finite(p.turnRate)) || (p.target !== undefined && !p.target.every(finite))) {
      return this.#reject({ commandId: c.commandId ?? '' }, 'MALFORMED')
    }
    if (c.type === 'ESTOP') { this.#estop = true; this.#state = 'ESTOP'; this.#halt(); return this.#accept(c) }
    if (c.type === 'STOP') { this.#halt(); return this.#accept(c) }
    if (c.type === 'ESTOP_RESET') {
      if (c.origin !== 'OPERATOR') return this.#reject(c, 'NOT_AUTHORIZED')
      if (this.#state !== 'ESTOP' && this.#state !== 'SAFE_STOP') return this.#accept(c)
      if (!this.#fresh(nowMs)) return this.#reject(c, 'HEARTBEAT_STALE')
      this.#estop = false
      this.#fault = 'NONE'
      this.#state = this.#deployed ? 'RUNNING' : 'IDLE'
      return this.#accept(c)
    }
    if (this.#state === 'ESTOP') return this.#reject(c, 'ESTOP_LATCHED')
    if (this.#state === 'SAFE_STOP') return this.#reject(c, 'SAFE_STOP_ACTIVE')
    if (c.type === 'DEPLOY') {
      if (!this.#fresh(nowMs)) return this.#reject(c, 'HEARTBEAT_STALE')
      this.#deployed = true
      this.#state = 'RUNNING'
      return this.#accept(c)
    }
    if (!this.#deployed || this.#state !== 'RUNNING') return this.#reject(c, 'NOT_DEPLOYED')
    if (!this.#fresh(nowMs)) return this.#reject(c, 'HEARTBEAT_STALE')
    switch (c.type) {
      case 'MOVE':
        if (this.#mode === 'TRANSFORMING') return this.#reject(c, 'MODE_NOT_ALLOWED')
        if (Math.abs(p.velocity ?? 0) > this.#limit()) return this.#reject(c, 'VELOCITY_OUT_OF_BOUNDS')
        this.#velocity = p.velocity ?? 0
        return this.#accept(c)
      case 'TURN':
        if (this.#mode === 'TRANSFORMING') return this.#reject(c, 'MODE_NOT_ALLOWED')
        if (Math.abs(p.turnRate ?? 0) > this.cfg.maxTurnRate) return this.#reject(c, 'VELOCITY_OUT_OF_BOUNDS')
        this.#turnRate = p.turnRate ?? 0
        return this.#accept(c)
      case 'SET_MODE': {
        const want = p.mode
        if (!want || want === 'TRANSFORMING' || this.#mode === 'TRANSFORMING') return this.#reject(c, 'MODE_NOT_ALLOWED')
        if (want === this.#mode) return this.#accept(c)
        this.#halt()
        this.#transformTarget = want
        this.#mode = want === 'SPHERICAL' || this.#mode === 'SPHERICAL' ? 'TRANSFORMING' : want
        return this.#accept(c)
      }
      case 'DOCK_POD':
        return isHexapod(this.#mode) ? this.#accept(c) : this.#reject(c, 'MODE_NOT_ALLOWED')
      case 'CLEAR_DEBRIS':
      case 'DELIVER_FIRST_AID':
      case 'ENTER_UNSTABLE_ZONE': {
        const [tx, ty, tz] = p.target ?? [0, 0, 0]
        if (!this.#inBounds(tx, ty, tz)) return this.#reject(c, 'POSE_OUT_OF_BOUNDS')
        if (c.type !== 'ENTER_UNSTABLE_ZONE' && !isHexapod(this.#mode)) return this.#reject(c, 'MODE_NOT_ALLOWED')
        if (!c.approvalId) return this.#reject(c, 'APPROVAL_MISSING')
        const a = this.#approvals.get(c.approvalId)
        if (!a || a.decision !== 'APPROVED' || a.commandId !== c.commandId || a.kind !== KIND_FOR[c.type]) {
          return this.#reject(c, 'APPROVAL_NOT_GRANTED')
        }
        this.#approvals.delete(c.approvalId) // single use
        return this.#accept(c)
      }
      default:
        return this.#reject(c, 'MALFORMED')
    }
  }

  tick(nowMs: number): void {
    const dt = this.#lastTick < 0 ? 0 : (nowMs - this.#lastTick) / 1000
    this.#lastTick = nowMs
    if (this.#state === 'RUNNING' && !this.#fresh(nowMs)) {
      this.#state = 'SAFE_STOP'
      this.#fault = 'COMMS_LOSS'
      this.#halt()
    }
    if (this.#state !== 'RUNNING' || dt <= 0) return
    this.#battery = Math.max(0, this.#battery - dt * (0.01 + 0.02 * Math.abs(this.#velocity)))
    if (this.#mode === 'TRANSFORMING') {
      const goal = this.#transformTarget === 'SPHERICAL' ? 100 : 0
      const step = this.cfg.transformRatePctPerSec * dt
      if (Math.abs(goal - this.#progress) <= step) { this.#progress = goal; this.#mode = this.#transformTarget }
      else this.#progress += goal > this.#progress ? step : -step
      return
    }
    this.#pose.heading += this.#turnRate * dt
    const nx = this.#pose.x + this.#velocity * dt * Math.sin(this.#pose.heading)
    const nz = this.#pose.z + this.#velocity * dt * Math.cos(this.#pose.heading)
    if (!this.#inBounds(nx, this.#pose.y, nz)) { this.#halt(); this.#lastReject = 'POSE_OUT_OF_BOUNDS' }
    else { this.#pose.x = nx; this.#pose.z = nz }
  }

  telemetry(nowMs: number): Telemetry {
    const fresh = this.#fresh(nowMs)
    return {
      schemaVersion: '1.0', simulated: true, timestampMs: Math.round(nowMs), robotId: this.cfg.robotId,
      pose: { ...this.#pose }, operatingMode: this.#mode,
      transformationProgress: Math.round(this.#progress * 10) / 10,
      velocity: Math.abs(this.#velocity),
      battery: Math.round(this.#battery * 10) / 10,
      linkQuality: fresh ? 96 : 8,
      fault: this.#fault,
      controller: {
        state: this.#state, estopLatched: this.#estop, watchdogOk: fresh,
        lastHeartbeatMs: Math.round(this.#lastHeartbeat),
        ...(this.#lastReject ? { lastRejectReason: this.#lastReject } : {}),
      },
    }
  }
}
