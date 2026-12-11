
import type { SurvivorIncident } from '../../schemas/ts/index.ts'

import { analyzeSensorReadings } from './pipeline.ts'
import type { SensorAnalysisResult } from './pipeline.ts'

import { createCameraIncidents } from './camera.ts'

export type RescueInputResult =
  | {
      ok: false
      errors: {
        source: 'SENSORS' | 'CAMERA'
        messages: string[]
      }[]
    }
  | {
      ok: true
      sensorAnalysis: Extract<SensorAnalysisResult, { ok: true }>
      cameraIncidents: SurvivorIncident[]
    }

export function processRescueInputs(
  sensorInput: unknown,
  cameraInput: unknown,
): RescueInputResult {
  const sensorResult = analyzeSensorReadings(sensorInput)
  const cameraResult = createCameraIncidents(cameraInput)

  const errors: {
    source: 'SENSORS' | 'CAMERA'
    messages: string[]
  }[] = []

  if (!sensorResult.ok) {
    errors.push({
      source: 'SENSORS',
      messages: sensorResult.errors,
    })
  }

  if (!cameraResult.ok) {
    errors.push({
      source: 'CAMERA',
      messages: cameraResult.errors,
    })
  }

  // Explicitly narrow both results before accessing success-only fields.
  if (!sensorResult.ok || !cameraResult.ok) {
    return {
      ok: false,
      errors,
    }
  }

  return {
    ok: true,
    sensorAnalysis: sensorResult,
    cameraIncidents: cameraResult.incidents,
  }
}
