
import test from 'node:test'
import assert from 'node:assert/strict'

import { analyzeSensorReadings } from '../src/pipeline.ts'

const validSensor = {
  schemaVersion: '1.0',
  simulated: true,
  timestampMs: 1000,
  robotId: 'robot-01',
  readings: {
    thermal: { value: 35, unit: 'degC', status: 'ACTIVE', updatedAtMs: 1000 },
    acoustic: { value: 58, unit: 'dB', status: 'ACTIVE', updatedAtMs: 1000 },
    co2: { value: 1400, unit: 'ppm', status: 'ACTIVE', updatedAtMs: 1000 },
    lidar: { value: 0.5, unit: 'm', status: 'ACTIVE', updatedAtMs: 1000 },
  },
}

test('analyzes valid sensor readings', () => {
  const result = analyzeSensorReadings(validSensor)

  assert.equal(result.ok, true)

  if (!result.ok) return

  assert.ok(result.fusion.survivorConfidence >= 0)
  assert.ok(result.fusion.survivorConfidence <= 95)

  assert.ok(result.fusion.hazardConfidence >= 0)
  assert.ok(result.fusion.hazardConfidence <= 95)

  assert.ok(result.fusion.evidence.length > 0)
})

test('rejects invalid sensor messages before fusion', () => {
  const invalid = {
    ...validSensor,
    simulated: false,
  }

  const result = analyzeSensorReadings(invalid)

  assert.equal(result.ok, false)

  if (!result.ok) {
    assert.ok(result.errors.length > 0)
  }
})

test('ignores stale readings during confidence fusion', () => {
  const staleSensor = {
    ...validSensor,
    readings: {
      ...validSensor.readings,
      thermal: {
        ...validSensor.readings.thermal,
        status: 'STALE',
      },
    },
  }

  const result = analyzeSensorReadings(staleSensor)

  assert.equal(result.ok, true)

  if (!result.ok) return

  assert.ok(result.fusion.ignored.includes('thermal'))
})
