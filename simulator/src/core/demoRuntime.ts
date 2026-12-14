// In-process controller + sensor engine for `--standalone` runs, the dashboard demo mode and tests.
// Time is injected: the caller passes `nowMs` (ms since mission start). No timers and no Node imports here.
import type { HitlApproval, MissionCommand, SensorReadings, Telemetry } from '../../../schemas/ts/index.ts'
import { SensorEngine, type EngineOptions } from './engine.ts'
import { LocalController, type Ack } from './localController.ts'
import { H04, inWindow } from './scenario.ts'

export interface RuntimeOptions extends EngineOptions {
  /** Send a heartbeat every 500 ms while the link is up. Real clients (agent, dashboard) do this on the live system. */
  autoHeartbeat?: boolean
  /** Drop the heartbeat during the H-04 window (t = 120 s for 10 s). */
  scriptedFaults?: boolean
}

export class DemoRuntime {
  controller = new LocalController()
  engine: SensorEngine
  readonly opts: Required<Pick<RuntimeOptions, 'autoHeartbeat' | 'scriptedFaults'>>
  #engineOpts: EngineOptions
  #lastBeat = -Infinity
  #linkDownUntil = -1
  #everPrimed = false

  constructor(opts: RuntimeOptions = {}) {
    this.opts = { autoHeartbeat: opts.autoHeartbeat ?? true, scriptedFaults: opts.scriptedFaults ?? true }
    this.#engineOpts = { staleAfterMs: opts.staleAfterMs, noise: opts.noise }
    this.engine = new SensorEngine(this.#engineOpts)
  }

  reset(): void {
    this.controller = new LocalController()
    this.engine = new SensorEngine(this.#engineOpts)
    this.#lastBeat = -Infinity
    this.#linkDownUntil = -1
    this.#everPrimed = false
  }

  /** Manual fault injection: heartbeats stop until `nowMs + durationMs`. */
  dropLink(nowMs: number, durationMs: number): void { this.#linkDownUntil = nowMs + durationMs }
  restoreLink(): void { this.#linkDownUntil = -1 }

  linkUp(nowMs: number): boolean {
    if (nowMs < this.#linkDownUntil) return false
    return !(this.opts.scriptedFaults && inWindow(H04, nowMs))
  }

  /** An external client heartbeat (agent or dashboard). Ignored while the link is down. */
  heartbeat(nowMs: number): boolean {
    if (!this.linkUp(nowMs)) return false
    this.controller.heartbeat(nowMs)
    return true
  }

  handle(cmd: MissionCommand, nowMs: number): Ack {
    // The first accepted command can arrive between ticks. Bring the controller clock up to date first.
    this.controller.tick(nowMs)
    const ack = this.controller.handle(cmd, nowMs)
    if (ack.accepted && cmd.type === 'CLEAR_DEBRIS') this.engine.clearObstacle(cmd.params?.targetId ?? 'D-02')
    return ack
  }

  approve(a: HitlApproval): void { this.controller.onApproval(a) }

  /** Advance one step. Call at about 10-20 Hz. */
  advance(nowMs: number): void {
    if (this.opts.autoHeartbeat && nowMs - this.#lastBeat >= 500 && this.linkUp(nowMs)) {
      this.controller.heartbeat(nowMs)
      this.#lastBeat = nowMs
    }
    this.controller.tick(nowMs)
  }

  telemetry(nowMs: number): Telemetry {
    const t = this.controller.telemetry(nowMs)
    this.engine.ingestTelemetry(t, nowMs)
    this.#everPrimed = true
    return t
  }

  sensors(nowMs: number): SensorReadings | null {
    if (!this.#everPrimed) this.telemetry(nowMs)
    return this.engine.step(nowMs)
  }
}
