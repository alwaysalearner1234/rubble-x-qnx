import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SensorEngine } from '../src/core/engine.ts'
import { LocalController } from '../src/core/localController.ts'
import { validateSensorReadings } from '../src/schemaValidate.ts'
import type { Telemetry } from '../../schemas/ts/index.ts'

function telemetry(over: Partial<Telemetry> & { hb?: number; t?: number; pose?: Telemetry['pose'] } = {}): Telemetry {
  return {
    schemaVersion: '1.0', simulated: true, timestampMs: over.t ?? 10_000, robotId: 'rx-01',
    pose: over.pose ?? { x: 6, y: 0, z: -4, heading: 0 }, operatingMode: 'CRAWLING', transformationProgress: 0,
    velocity: 0, battery: 99, linkQuality: 96, fault: 'NONE',
    controller: { state: 'RUNNING', estopLatched: false, watchdogOk: true, lastHeartbeatMs: over.hb ?? 9_900 },
  }
}

test('no message before the first telemetry frame', () => {
  assert.equal(new SensorEngine().step(0), null)
})

test('readings are live while the heartbeat is younger than 3000 ms', () => {
  const e = new SensorEngine({ noise: 0 })
  e.ingestTelemetry(telemetry(), 1000)
  const msg = e.step(1000)!
  assert.ok(msg.readings.thermal.status === 'SIGNAL' && msg.readings.thermal.value === 34)
  assert.notEqual(msg.readings.co2.status, 'STALE')
  // 2.9 s later, heartbeat age is 100 + 2900 = 3000, not above the limit
  assert.notEqual(e.step(3900)!.readings.thermal.status, 'STALE')
})

test('all modalities become STALE once the heartbeat is older than 3000 ms, values and timestamps held', () => {
  const e = new SensorEngine({ noise: 0 })
  e.ingestTelemetry(telemetry({ t: 10_000, hb: 9_900 }), 0)
  const live = e.step(0)!
  // Telemetry keeps arriving but the heartbeat stopped (H-04): lastHeartbeatMs stays at 9900.
  e.ingestTelemetry(telemetry({ t: 14_000, hb: 9_900, pose: { x: 0, y: 0, z: 0, heading: 0 } }), 4_000)
  const stale = e.step(4_000)!
  for (const k of ['thermal', 'acoustic', 'co2', 'lidar', 'instability'] as const) {
    assert.equal(stale.readings[k]!.status, 'STALE', k)
    assert.equal(stale.readings[k]!.value, live.readings[k]!.value, `${k} value held`)
    assert.equal(stale.readings[k]!.updatedAtMs, live.readings[k]!.updatedAtMs, `${k} timestamp held`)
  }
  assert.ok(validateSensorReadings(stale).ok)
})

test('a silent telemetry link also goes STALE and recovers when frames and heartbeat return', () => {
  const e = new SensorEngine({ noise: 0 })
  e.ingestTelemetry(telemetry({ t: 10_000, hb: 10_000 }), 0)
  assert.equal(e.isStale(2_900), false)
  assert.equal(e.step(3_500)!.readings.thermal.status, 'STALE')
  e.ingestTelemetry(telemetry({ t: 14_000, hb: 13_900 }), 4_000)
  assert.notEqual(e.step(4_000)!.readings.thermal.status, 'STALE')
})

test('H-04 end to end with the controller twin: link loss trips SAFE_STOP and sensors go STALE, then recover', () => {
  const c = new LocalController()
  const e = new SensorEngine({ noise: 0 })
  let t = 0
  const run = (untilMs: number, beat: boolean): void => {
    for (; t <= untilMs; t += 100) {
      if (beat && t % 500 === 0) c.heartbeat(t)
      c.tick(t)
      e.ingestTelemetry(c.telemetry(t), t)
    }
  }
  run(1000, true)
  assert.equal(e.step(t)!.readings.thermal.status === 'STALE', false)
  c.handle({ schemaVersion: '1.0', simulated: true, timestampMs: t, commandId: 'd1', robotId: 'rx-01', type: 'DEPLOY', origin: 'OPERATOR' }, t)
  run(2000, true)
  run(6000, false) // link drops
  assert.equal(c.telemetry(t).controller.state, 'SAFE_STOP')
  assert.equal(c.telemetry(t).fault, 'COMMS_LOSS')
  assert.equal(e.step(t)!.readings.thermal.status, 'STALE')
  run(7000, true) // link back
  assert.notEqual(e.step(t)!.readings.thermal.status, 'STALE')
  assert.equal(c.telemetry(t).controller.state, 'SAFE_STOP', 'controller still needs an operator reset')
})

test('every emitted message validates against sensor_readings.schema.json, live or stale', () => {
  const e = new SensorEngine()
  e.ingestTelemetry(telemetry(), 0)
  for (const now of [0, 1_000, 5_000, 20_000]) {
    const m = e.step(now)!
    const v = validateSensorReadings(m)
    assert.ok(v.ok, v.ok ? '' : v.errors.join('; '))
    assert.equal(m.simulated, true)
  }
})

test('clearing D-02 changes what the engine reports near survivor 2', () => {
  const e = new SensorEngine({ noise: 0 })
  e.ingestTelemetry(telemetry({ t: 1000, hb: 900, pose: { x: 13.5, y: 0, z: 4, heading: 0 } }), 0)
  const before = e.step(0)!.readings.thermal.value
  e.clearObstacle('D-02')
  const after = e.step(0)!.readings.thermal.value
  assert.ok(after > before + 3)
})
