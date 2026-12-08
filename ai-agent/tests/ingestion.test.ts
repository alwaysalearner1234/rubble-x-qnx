
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  validateSensorReadings,
  validateSurvivorIncident,
} from '../src/ingestion.ts'

import type {
  SensorReadings,
  SurvivorIncident,
} from '../../schemas/ts/index.ts'

const validSensor: SensorReadings = {
  schemaVersion: '1.0',
  simulated: true,
  timestampMs: 1000,
  robotId: 'robot-01',
  readings: {
    thermal: { value: 32, unit: 'degC', status: 'ACTIVE', updatedAtMs: 1000 },
    acoustic: { value: 45, unit: 'dB', status: 'ACTIVE', updatedAtMs: 1000 },
    co2: { value: 900, unit: 'ppm', status: 'ACTIVE', updatedAtMs: 1000 },
    lidar: { value: 2.5, unit: 'm', status: 'ACTIVE', updatedAtMs: 1000 },
  },
}

const validIncident: SurvivorIncident = {
  schemaVersion: '1.0',
  simulated: true,
  timestampMs: 1000,
  incidentId: 'incident-01',
  status: 'SIGNAL_MARKED',
  position: [1, 2, 3],
  confidence: 85,
  evidence: ['THERMAL', 'OPTICAL'],
}

test('accepts valid sensor readings', () => {
  const result = validateSensorReadings(validSensor)
  assert.equal(result.ok, true)
})

test('accepts a valid survivor incident', () => {
  const result = validateSurvivorIncident(validIncident)
  assert.equal(result.ok, true)
})

test('rejects survivor confidence above 95', () => {
  const invalid = { ...validIncident, confidence: 100 }
  const result = validateSurvivorIncident(invalid)

  assert.equal(result.ok, false)
})

test('rejects an incident without an incident ID', () => {
  const { incidentId, ...invalid } = validIncident
  const result = validateSurvivorIncident(invalid)

  assert.equal(result.ok, false)
})

test('rejects an incident with an invalid position', () => {
  const invalid = { ...validIncident, position: [1, 2] }
  const result = validateSurvivorIncident(invalid)

  assert.equal(result.ok, false)
})

test('rejects non-simulated sensor readings', () => {
  const invalid = { ...validSensor, simulated: false }
  const result = validateSensorReadings(invalid)

  assert.equal(result.ok, false)
})
