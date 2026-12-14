
import type { SurvivorIncident } from '../../schemas/ts/index.ts'
import { validateSurvivorIncident } from './ingestion.ts'

export interface CameraDetection {
  cameraId: string
  frameId: string
  timestampMs: number
  detections: Array<{
    type: 'PERSON' | 'OBSTACLE'
    confidence: number
    position: [number, number, number]
  }>
}

export type CameraResult =
  | { ok: false; errors: string[] }
  | { ok: true; incidents: SurvivorIncident[] }

function isValidCameraDetection(
  input: unknown,
): input is CameraDetection {
  if (typeof input !== 'object' || input === null) return false

  const data = input as Record<string, unknown>

  if (typeof data.cameraId !== 'string' || !data.cameraId.trim()) return false
  if (typeof data.frameId !== 'string' || !data.frameId.trim()) return false
  if (!Number.isSafeInteger(data.timestampMs) || (data.timestampMs as number) < 0) return false
  if (!Array.isArray(data.detections)) return false

  return data.detections.every((item: unknown) => {
    if (typeof item !== 'object' || item === null) return false

    const detection = item as Record<string, unknown>

    return (
      (detection.type === 'PERSON' || detection.type === 'OBSTACLE') &&
      typeof detection.confidence === 'number' &&
      Number.isFinite(detection.confidence) &&
      detection.confidence >= 0 &&
      detection.confidence <= 1 &&
      Array.isArray(detection.position) &&
      detection.position.length === 3 &&
      detection.position.every(
        (coordinate: unknown) =>
          typeof coordinate === 'number' && Number.isFinite(coordinate),
      )
    )
  })
}

export function createCameraIncidents(input: unknown): CameraResult {
  if (!isValidCameraDetection(input)) {
    return {
      ok: false,
      errors: ['Invalid camera detection payload'],
    }
  }

  const incidents: SurvivorIncident[] = []

  for (const detection of input.detections) {
    if (detection.type !== 'PERSON') continue

    const incident: SurvivorIncident = {
      schemaVersion: '1.0',
      simulated: true,
      timestampMs: input.timestampMs,
      incidentId: `${input.cameraId}-${input.frameId}-${incidents.length + 1}`,
      status: 'SIGNAL_MARKED',
      position: detection.position,
      confidence: Math.min(95, Math.round(detection.confidence * 100)),
      evidence: ['OPTICAL'],
    }

    const validation = validateSurvivorIncident(incident)

    if (!validation.ok) {
      return { ok: false, errors: validation.errors }
    }

    incidents.push(validation.value)
  }

  return { ok: true, incidents }
}
