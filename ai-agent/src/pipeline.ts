
import type { SensorReadings } from '../../schemas/ts/index.ts'

import { fuse } from './confidence.ts'
import type { Fusion } from './confidence.ts'
import { validateSensorReadings } from './ingestion.ts'

// The result can either contain validation errors
// or successfully validated data with its confidence analysis.
export type SensorAnalysisResult =
  | {
      ok: false
      errors: string[]
    }
  | {
      ok: true
      sensorReadings: SensorReadings
      fusion: Fusion
    }

export function analyzeSensorReadings(
  input: unknown,
): SensorAnalysisResult {
  // Step 1: Validate the incoming message.
  const validation = validateSensorReadings(input)

  // Stop immediately if the message is invalid.
  if (!validation.ok) {
    return validation
  }

  // Step 2: Fuse the validated sensor readings.
  const fusion = fuse(validation.value.readings)

  // Step 3: Return both the original data and analysis.
  return {
    ok: true,
    sensorReadings: validation.value,
    fusion,
  }
}
