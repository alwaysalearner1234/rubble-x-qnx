// Links from the agent to the QNX controller.
//  - WsQnxClient: live ws://localhost:9000/control (commands, approvals, HEARTBEAT) and /telemetry.
//  - LocalQnxClient: in-process fallback around the simulator's controller twin, for offline integration tests.
// The controller stays the safety authority. These clients only carry messages.
import { WebSocket } from 'ws'
import type { HitlApproval, MissionCommand, Telemetry } from '../../schemas/ts/index.ts'
import type { QnxAck, QnxClient } from './agent.ts'
import type { DemoRuntime } from '../../simulator/src/core/demoRuntime.ts'

export interface QnxLink extends QnxClient {
  start(): void
  stop(): Promise<void>
  connected(): boolean
  latestTelemetry(): Telemetry | null
  onTelemetry(cb: (t: Telemetry) => void): () => void
  /** Fault injection for the H-04 comms-loss demo: stop sending heartbeats for `ms`. */
  pauseHeartbeat(ms: number): void
  heartbeatsSent(): number
}

export interface HeartbeatMessage { type: 'HEARTBEAT'; timestampMs: number }

abstract class LinkBase {
  protected listeners = new Set<(t: Telemetry) => void>()
  protected telemetry: Telemetry | null = null
  protected beats = 0
  protected pausedUntil = -1
  onTelemetry(cb: (t: Telemetry) => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb) }
  latestTelemetry(): Telemetry | null { return this.telemetry }
  heartbeatsSent(): number { return this.beats }
  protected publish(t: Telemetry): void { this.telemetry = t; for (const l of this.listeners) l(t) }
}

export interface WsQnxOptions {
  /** e.g. ws://localhost:9000 */
  baseUrl?: string
  heartbeatMs?: number
  ackTimeoutMs?: number
  reconnectMs?: number
  /** ms since mission start, used for heartbeat timestamps. */
  now?: () => number
}

export class WsQnxClient extends LinkBase implements QnxLink {
  readonly #base: string
  readonly #hbMs: number
  readonly #ackMs: number
  readonly #retryMs: number
  readonly #now: () => number
  #control: WebSocket | null = null
  #tel: WebSocket | null = null
  #hb: NodeJS.Timeout | undefined
  #retry = new Set<NodeJS.Timeout>()
  #stopped = true
  #pending = new Map<string, (a: QnxAck) => void>()

  constructor(opts: WsQnxOptions = {}) {
    super()
    this.#base = opts.baseUrl ?? 'ws://localhost:9000'
    this.#hbMs = opts.heartbeatMs ?? 500
    this.#ackMs = opts.ackTimeoutMs ?? 2000
    this.#retryMs = opts.reconnectMs ?? 1000
    const t0 = Date.now()
    this.#now = opts.now ?? (() => Date.now() - t0)
  }

  start(): void {
    if (!this.#stopped) return
    this.#stopped = false
    this.#openControl()
    this.#openTelemetry()
    this.#hb = setInterval(() => this.#beat(), this.#hbMs)
  }

  async stop(): Promise<void> {
    this.#stopped = true
    clearInterval(this.#hb)
    for (const t of this.#retry) clearTimeout(t)
    this.#retry.clear()
    this.#control?.terminate()
    this.#tel?.terminate()
    for (const [, resolve] of this.#pending) resolve({ accepted: false, reason: 'QNX_UNAVAILABLE' })
    this.#pending.clear()
  }

  connected(): boolean { return this.#control?.readyState === WebSocket.OPEN }

  pauseHeartbeat(ms: number): void { this.pausedUntil = Date.now() + ms }

  #beat(): void {
    if (Date.now() < this.pausedUntil || !this.connected()) return
    const msg: HeartbeatMessage = { type: 'HEARTBEAT', timestampMs: this.#now() }
    this.#control!.send(JSON.stringify(msg))
    this.beats++
  }

  #reconnect(fn: () => void): void {
    if (this.#stopped) return
    const t = setTimeout(() => { this.#retry.delete(t); fn() }, this.#retryMs)
    this.#retry.add(t)
  }

  #openControl(): void {
    const ws = new WebSocket(`${this.#base}/control`)
    this.#control = ws
    ws.on('message', raw => {
      try {
        const m = JSON.parse(raw.toString())
        if (m && typeof m.commandId === 'string' && typeof m.accepted === 'boolean') {
          const resolve = this.#pending.get(m.commandId)
          this.#pending.delete(m.commandId)
          resolve?.({ accepted: m.accepted, ...(m.reason ? { reason: String(m.reason) } : {}) })
        }
      } catch { /* ignore */ }
    })
    ws.on('error', () => { /* close follows */ })
    ws.on('close', () => this.#reconnect(() => this.#openControl()))
  }

  #openTelemetry(): void {
    const ws = new WebSocket(`${this.#base}/telemetry`)
    this.#tel = ws
    ws.on('message', raw => {
      try { const t = JSON.parse(raw.toString()); if (t?.simulated === true && t.pose) this.publish(t as Telemetry) } catch { /* ignore */ }
    })
    ws.on('error', () => { /* close follows */ })
    ws.on('close', () => this.#reconnect(() => this.#openTelemetry()))
  }

  send(cmd: MissionCommand): Promise<QnxAck> {
    if (!this.connected()) return Promise.resolve({ accepted: false, reason: 'QNX_UNAVAILABLE' })
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.#pending.delete(cmd.commandId); resolve({ accepted: false, reason: 'ACK_TIMEOUT' }) }, this.#ackMs)
      this.#pending.set(cmd.commandId, ack => { clearTimeout(timer); resolve(ack) })
      this.#control!.send(JSON.stringify(cmd))
    })
  }

  notifyApproval(a: HitlApproval): void {
    if (this.connected()) this.#control!.send(JSON.stringify(a))
  }
}

export interface LocalQnxOptions {
  runtime: DemoRuntime
  /** ms since mission start. Tests pass a fake clock. */
  clock: () => number
  heartbeatMs?: number
}

/** In-process fallback. Same interface as the live client, no sockets. */
export class LocalQnxClient extends LinkBase implements QnxLink {
  readonly runtime: DemoRuntime
  readonly #clock: () => number
  readonly #hbMs: number
  #timer: NodeJS.Timeout | undefined
  #running = false
  #lastBeatAt = -Infinity

  constructor(opts: LocalQnxOptions) {
    super()
    this.runtime = opts.runtime
    this.#clock = opts.clock
    this.#hbMs = opts.heartbeatMs ?? 500
  }

  /** Real-time mode: heartbeat and controller ticks on timers. Tests call beat()/step() by hand instead. */
  start(): void {
    if (this.#running) return
    this.#running = true
    this.#timer = setInterval(() => { this.beat(); this.step() }, Math.min(this.#hbMs, 50))
    this.#lastBeatAt = -Infinity
  }

  async stop(): Promise<void> { this.#running = false; clearInterval(this.#timer) }
  connected(): boolean { return true }
  pauseHeartbeat(ms: number): void { this.pausedUntil = this.#clock() + ms }

  /** Send one heartbeat now (rate limited by the caller). Returns false while paused or while the link is down. */
  beat(): boolean {
    const now = this.#clock()
    if (this.#running && now - this.#lastBeatAt < this.#hbMs) return false
    if (now < this.pausedUntil) return false
    const ok = this.runtime.heartbeat(now)
    if (ok) { this.beats++; this.#lastBeatAt = now }
    return ok
  }

  /** Advance the controller and publish telemetry. */
  step(): Telemetry {
    const now = this.#clock()
    this.runtime.advance(now)
    const t = this.runtime.telemetry(now)
    this.publish(t)
    return t
  }

  async send(cmd: MissionCommand): Promise<QnxAck> {
    const ack = this.runtime.handle(cmd, this.#clock())
    this.publish(this.runtime.telemetry(this.#clock()))
    return { accepted: ack.accepted, ...(ack.reason ? { reason: ack.reason } : {}) }
  }

  notifyApproval(a: HitlApproval): void { this.runtime.approve(a) }
}
