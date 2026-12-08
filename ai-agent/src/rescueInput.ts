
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
  // Process sensor readings through the existing sensor pipeline.
  const sensorResult = analyzeSensorReadings(sensorInput)

  // Process camera detections through camera validation.
  const cameraResult = createCameraIncidents(cameraInput)

  // Collect errors from either input source.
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

  // Do not return a successful combined result if either input is invalid.
  if (errors.length > 0) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    sensorAnalysis: sensorResult,
    cameraIncidents: cameraResult.incidents,
  }
}
