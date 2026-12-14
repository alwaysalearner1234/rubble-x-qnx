// Sensor engine. Telemetry in, schema-shaped `sensor_readings` out.
// Robot pose, mode and heartbeat come only from QNX telemetry. Time is injected so tests need no real clock.
import type { SensorReadings, Telemetry } from '../../../schemas/ts/index.ts'
import { STALE_AFTER_MS } from './scenario.ts'
import { computeReadings, markStale } from './sensorModel.ts'

export interface EngineOptions {
  /** Staleness window. Defaults to 3000 ms. */
  staleAfterMs?: number
  /** Wobble multiplier, 0 for exact values. */
  noise?: number
}

export class SensorEngine {
  #telemetry: Telemetry | null = null
  /** Local clock (ms) when the last telemetry frame arrived. */
  #receivedAt = 0
  #last: SensorReadings['readings'] | null = null
  #cleared = new Set<string>()
  readonly staleAfterMs: number
  readonly noise: number

  constructor(opts: EngineOptions = {}) {
    this.staleAfterMs = opts.staleAfterMs ?? STALE_AFTER_MS
    this.noise = opts.noise ?? 1
  }

  /** Feed one QNX telemetry frame. `nowMs` is the local clock at arrival. */
  ingestTelemetry(t: Telemetry, nowMs: number): void {
    this.#telemetry = t
    this.#receivedAt = nowMs
  }

  /** Scenario event, e.g. an accepted CLEAR_DEBRIS for D-02. */
  clearObstacle(id: string): void { this.#cleared.add(id) }
  reset(): void { this.#telemetry = null; this.#last = null; this.#cleared.clear() }
  clearedObstacles(): string[] { return [...this.#cleared] }
  get telemetry(): Telemetry | null { return this.#telemetry }

  /** Mission time estimated from the last telemetry frame. */
  missionMs(nowMs: number): number {
    if (!this.#telemetry) return 0
    return this.#telemetry.timestampMs + Math.max(0, nowMs - this.#receivedAt)
  }

  /**
   * Age of the controller heartbeat as seen by the last telemetry frame, grown by the time since that frame.
   * It also covers a silent telemetry link: if no frame arrives, the age keeps growing.
   */
  heartbeatAgeMs(nowMs: number): number {
    if (!this.#telemetry) return Infinity
    return Math.max(0, this.missionMs(nowMs) - this.#telemetry.controller.lastHeartbeatMs)
  }

  isStale(nowMs: number): boolean { return this.heartbeatAgeMs(nowMs) > this.staleAfterMs }

  /** Next `sensor_readings` message, or null until the first telemetry frame arrives. */
  step(nowMs: number): SensorReadings | null {
    const t = this.#telemetry
    if (!t) return null
    const missionMs = Math.round(this.missionMs(nowMs))
    let readings: SensorReadings['readings']
    if (this.isStale(nowMs)) {
      // Hold the last fresh values and timestamps. With no earlier value, compute once and tag it.
      this.#last ??= computeReadings([t.pose.x, t.pose.y, t.pose.z], {
        clearedObstacles: [...this.#cleared], missionMs, noise: this.noise,
      })
      readings = markStale(this.#last)
    } else {
      readings = computeReadings([t.pose.x, t.pose.y, t.pose.z], {
        clearedObstacles: [...this.#cleared], missionMs, noise: this.noise,
      })
      this.#last = readings
    }
    return { schemaVersion: '1.0', simulated: true, timestampMs: missionMs, robotId: t.robotId, readings }
  }
}
