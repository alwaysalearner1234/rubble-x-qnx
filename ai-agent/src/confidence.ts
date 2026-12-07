// Bounded confidence scoring from fused sensor readings. All inputs are SIMULATED.
// Rule-based and deterministic. The output is illustrative, never a validated probability.
import type { SensorReadings } from '../../schemas/ts/index.ts'

export const MAX_CONFIDENCE = 95

type Readings = SensorReadings['readings']

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)
const ramp = (v: number, lo: number, hi: number): number => clamp01((v - lo) / (hi - lo))

/** Final clamp. Every score the agent emits goes through this. Integer 0..95. */
export function bound(pct: number): number {
  if (!Number.isFinite(pct)) return 0
  return Math.round(Math.min(MAX_CONFIDENCE, Math.max(0, pct)))
}

const WEIGHTS = { thermal: 0.4, acoustic: 0.3, co2: 0.3 } as const

export interface Fusion {
  /** 0..95 */
  survivorConfidence: number
  /** 0..95 */
  hazardConfidence: number
  evidence: Array<'THERMAL' | 'ACOUSTIC' | 'CO2'>
  /** Modalities ignored because the reading was STALE or ERROR. */
  ignored: string[]
}

export function fuse(readings: Readings | undefined): Fusion {
  if (!readings) return { survivorConfidence: 0, hazardConfidence: 0, evidence: [], ignored: ['ALL'] }

  const ignored: string[] = []
  const usable = (name: string, r: { status: string } | undefined): boolean => {
    if (!r) { ignored.push(name); return false }
    if (r.status === 'STALE' || r.status === 'ERROR') { ignored.push(name); return false }
    return true
  }

  const scores = {
    thermal: usable('thermal', readings.thermal) ? ramp(readings.thermal.value, 25, 36) : 0,
    acoustic: usable('acoustic', readings.acoustic) ? ramp(readings.acoustic.value, 35, 60) : 0,
    co2: usable('co2', readings.co2) ? ramp(readings.co2.value, 600, 1500) : 0,
  }

  // Missing or stale modalities count as zero, so losing a sensor lowers confidence.
  let raw = WEIGHTS.thermal * scores.thermal + WEIGHTS.acoustic * scores.acoustic + WEIGHTS.co2 * scores.co2
  const evidence = (Object.keys(scores) as Array<keyof typeof scores>)
    .filter(k => scores[k] >= 0.5)
    .map(k => k.toUpperCase() as 'THERMAL' | 'ACOUSTIC' | 'CO2')
  // Agreement between independent modalities is stronger evidence than any one alone.
  if (evidence.length >= 3) raw += 0.15
  else if (evidence.length === 2) raw += 0.1

  let hazard = 0
  if (usable('instability', readings.instability)) hazard += 0.7 * ramp(readings.instability!.value, 2, 8)
  if (usable('lidar', readings.lidar)) hazard += 0.3 * clamp01(1 - readings.lidar.value) // under 1 m is tight

  return {
    survivorConfidence: bound(clamp01(raw) * 100),
    hazardConfidence: bound(clamp01(hazard) * 100),
    evidence,
    ignored,
  }
}
