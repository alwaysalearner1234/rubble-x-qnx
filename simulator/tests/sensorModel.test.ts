import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeReadings, decay, isOccluded, modalValues } from '../src/core/sensorModel.ts'
import { SOURCES } from '../src/core/scenario.ts'
import { validateSensorReadings } from '../src/schemaValidate.ts'

const exact = (cleared: string[] = [], missionMs = 0) => ({ clearedObstacles: cleared, missionMs, noise: 0 })
const S1 = SOURCES.find(s => s.id === 'survivor-1')!
const S2 = SOURCES.find(s => s.id === 'survivor-2')!
const DECOY = SOURCES.find(s => s.id === 'decoy')!

test('decay is 1 at the source, 0 at the radius and monotonic in between', () => {
  assert.equal(decay(0, 9), 1)
  assert.equal(decay(9, 9), 0)
  assert.equal(decay(20, 9), 0)
  let prev = 1
  for (let d = 1; d <= 9; d++) { const v = decay(d, 9); assert.ok(v < prev); prev = v }
})

test('survivor 1 readings match the demo scenario at the source', () => {
  const m = modalValues(S1.position, exact())
  assert.equal(m.thermalC, 34)
  assert.equal(m.acousticDb, 52)
  assert.equal(m.co2ppm, 1250)
})

test('thermal, acoustic and CO2 fall with distance from survivor 1', () => {
  const at = (dx: number) => modalValues([S1.position[0] - dx, 0, S1.position[2]], exact())
  const [a, b, c, far] = [at(0), at(2), at(5), at(15)]
  for (const k of ['thermalC', 'acousticDb', 'co2ppm'] as const) {
    assert.ok(a[k] > b[k] && b[k] > c[k] && c[k] >= far[k], `${k} should decay`)
  }
  assert.equal(far.thermalC, 21) // ambient
  assert.equal(far.co2ppm, 420)
})

test('D-02 hides survivor 2 from thermal until it is cleared, acoustic still leaks through', () => {
  const west = [13.5, 0, 4] // D-02 sits between this point and survivor 2
  assert.equal(isOccluded(west, S2, []), true)
  const hidden = modalValues(west, exact())
  assert.equal(hidden.thermalC, 21)
  assert.ok(hidden.acousticDb > 32.5, 'acoustic is muffled, not blocked')
  const cleared = modalValues(west, exact(['D-02']))
  assert.ok(cleared.thermalC > 24, 'thermal appears once D-02 is cleared')
  assert.equal(isOccluded(west, S2, ['D-02']), false)
})

test('a robot on the far side of D-02 is not occluded, nor one approaching from another angle', () => {
  assert.equal(isOccluded([18, 0, 6], S2, []), false) // right next to survivor 2
  assert.equal(isOccluded([14, 0, 12], S2, []), false) // line of sight clears the debris disc
})

test('decoy shows heat with no acoustic or CO2 evidence', () => {
  const m = modalValues(DECOY.position, exact())
  assert.equal(m.thermalC, 36)
  assert.equal(m.acousticDb, 32)
  assert.equal(m.co2ppm, 420)
})

test('H-03 aftershock adds 2 to instability inside B2 for 20 s only', () => {
  const pos = [0, 0, 0]
  const base = computeReadings(pos, exact([], 85_000)).instability!.value
  const during = computeReadings(pos, exact([], 95_000)).instability!.value
  const after = computeReadings(pos, exact([], 111_000)).instability!.value
  assert.equal(Math.round((during - base) * 10) / 10, 2)
  assert.equal(after, base)
  const outside = computeReadings([0, 0, -20], exact([], 95_000)).instability!.value
  assert.equal(outside, computeReadings([0, 0, -20], exact([], 85_000)).instability!.value)
})

test('instability stays within 0-10 and is high beside the unstable wall (H-01)', () => {
  const nearWall = computeReadings([-14, 0, 0], exact()).instability!.value
  assert.ok(nearWall >= 5, `expected high instability, got ${nearWall}`)
  for (const x of [-30, -18, 0, 30]) {
    const v = computeReadings([x, 0, 0], exact([], 95_000)).instability!.value
    assert.ok(v >= 0 && v <= 10)
  }
})

test('emitted readings validate against sensor_readings.schema.json across the whole map', () => {
  for (let x = -30; x <= 30; x += 7.5) {
    for (let z = -30; z <= 30; z += 7.5) {
      const msg = { schemaVersion: '1.0', simulated: true, timestampMs: 5000, robotId: 'rx-01', readings: computeReadings([x, 0, z], { clearedObstacles: [], missionMs: 5000 }) }
      const v = validateSensorReadings(msg)
      assert.ok(v.ok, v.ok ? '' : v.errors.join('; '))
    }
  }
})
