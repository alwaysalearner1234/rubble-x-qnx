
import test from 'node:test'
import assert from 'node:assert/strict'

import { processRescueInputs } from '../src/rescueInput.ts'

const sensorInput = {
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

const cameraInput = {
  cameraId: 'camera-01',
  frameId: 'frame-105',
  timestampMs: 1000,
  detections: [
    {
      type: 'PERSON',
      confidence: 0.91,
      position: [2, 0, 4],
    },
  ],
}

test('processes valid sensor and camera inputs together', () => {
  const result = processRescueInputs(sensorInput, cameraInput)

  assert.equal(result.ok, true)

  if (!result.ok) return

  assert.ok(result.sensorAnalysis.fusion.survivorConfidence <= 95)
  assert.equal(result.cameraIncidents.length, 1)
  assert.equal(result.cameraIncidents[0].confidence, 91)
})

test('reports invalid sensor input', () => {
  const invalidSensors = {
    ...sensorInput,
    simulated: false,
  }

  const result = processRescueInputs(invalidSensors, cameraInput)

  assert.equal(result.ok, false)

  if (!result.ok) {
    assert.ok(result.errors.some(error => error.source === 'SENSORS'))
  }
})

test('reports invalid camera input', () => {
  const invalidCamera = {
    ...cameraInput,
    detections: [
      {
        type: 'PERSON',
        confidence: 1.5,
        position: [2, 0, 4],
      },
    ],
  }

  const result = processRescueInputs(sensorInput, invalidCamera)

  assert.equal(result.ok, false)

  if (!result.ok) {
    assert.ok(result.errors.some(error => error.source === 'CAMERA'))
  }
})

test('reports errors from both sources when both inputs are invalid', () => {
  const invalidSensors = {
    ...sensorInput,
    simulated: false,
  }

  const invalidCamera = {
    ...cameraInput,
    detections: [],
  }

  // Empty detections are valid, so make the camera ID invalid instead.
  const invalidCameraPayload = {
    ...invalidCamera,
    cameraId: '',
  }

  const result = processRescueInputs(
    invalidSensors,
    invalidCameraPayload,
  )

  assert.equal(result.ok, false)

  if (!result.ok) {
    assert.ok(result.errors.some(error => error.source === 'SENSORS'))
    assert.ok(result.errors.some(error => error.source === 'CAMERA'))
  }
})
