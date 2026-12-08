
import test from 'node:test'
import assert from 'node:assert/strict'

import { createCameraIncidents } from '../src/camera.ts'

const validCameraPayload = {
  cameraId: 'camera-01',
  frameId: 'frame-105',
  timestampMs: 5000,
  detections: [
    {
      type: 'PERSON',
      confidence: 0.91,
      position: [2, 0, 4],
    },
    {
      type: 'OBSTACLE',
      confidence: 0.95,
      position: [3, 0, 5],
    },
  ],
}

test('converts person detections into optical survivor incidents', () => {
  const result = createCameraIncidents(validCameraPayload)

  assert.equal(result.ok, true)
  if (!result.ok) return

  assert.equal(result.incidents.length, 1)
  assert.equal(result.incidents[0].confidence, 91)
  assert.deepEqual(result.incidents[0].evidence, ['OPTICAL'])
  assert.deepEqual(result.incidents[0].position, [2, 0, 4])
})

test('caps camera confidence at 95', () => {
  const payload = {
    ...validCameraPayload,
    detections: [
      {
        type: 'PERSON',
        confidence: 1,
        position: [1, 0, 2],
      },
    ],
  }

  const result = createCameraIncidents(payload)

  assert.equal(result.ok, true)
  if (!result.ok) return

  assert.equal(result.incidents[0].confidence, 95)
})

test('rejects confidence outside the 0 to 1 range', () => {
  const payload = {
    ...validCameraPayload,
    detections: [
      {
        type: 'PERSON',
        confidence: 1.5,
        position: [1, 0, 2],
      },
    ],
  }

  const result = createCameraIncidents(payload)

  assert.equal(result.ok, false)
})

test('rejects positions that do not contain three coordinates', () => {
  const payload = {
    ...validCameraPayload,
    detections: [
      {
        type: 'PERSON',
        confidence: 0.8,
        position: [1, 2],
      },
    ],
  }

  const result = createCameraIncidents(payload)

  assert.equal(result.ok, false)
})

test('rejects missing camera IDs', () => {
  const { cameraId, ...payload } = validCameraPayload

  const result = createCameraIncidents(payload)

  assert.equal(result.ok, false)
})

test('ignores obstacle detections', () => {
  const payload = {
    ...validCameraPayload,
    detections: [
      {
        type: 'OBSTACLE',
        confidence: 0.9,
        position: [1, 0, 2],
      },
    ],
  }

  const result = createCameraIncidents(payload)

  assert.equal(result.ok, true)
  if (!result.ok) return

  assert.equal(result.incidents.length, 0)
})
