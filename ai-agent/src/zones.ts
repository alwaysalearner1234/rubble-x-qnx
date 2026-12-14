// Priority ranking of search zones.
import { fuse, bound, type Fusion } from './confidence.ts'
import type { SensorReadings } from '../../schemas/ts/index.ts'

export type SectorState = 'UNSEARCHED' | 'ACTIVE_SEARCH' | 'HAZARD_BLOCKED' | 'CLEARED'

export interface ZoneInput {
  id: string
  state: SectorState
  center: [number, number, number]
  /** Latest readings for this zone. Undefined when never scanned. */
  readings?: SensorReadings['readings']
  /** Distance from the robot in metres. */
  distanceM: number
}

export interface RankedZone extends Fusion {
  id: string
  center: [number, number, number]
  /** Higher = search first. Not a probability. */
  priority: number
}

export interface Ranking {
  ranked: RankedZone[]
  excluded: Array<{ id: string; reason: string }>
}

export function rankZones(zones: readonly ZoneInput[]): Ranking {
  const ranked: RankedZone[] = []
  const excluded: Ranking['excluded'] = []
  for (const z of zones) {
    if (z.state === 'CLEARED') { excluded.push({ id: z.id, reason: 'already cleared' }); continue }
    if (z.state === 'HAZARD_BLOCKED') { excluded.push({ id: z.id, reason: 'hazard-blocked' }); continue }
    const f = fuse(z.readings)
    const distance = Number.isFinite(z.distanceM) ? Math.max(0, z.distanceM) : 100
    const priority = f.survivorConfidence - 0.25 * f.hazardConfidence - 0.5 * distance
    ranked.push({ id: z.id, center: z.center, priority: Math.round(priority * 10) / 10, ...f })
  }
  // Tie-break on id so the order is deterministic.
  ranked.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
  return { ranked, excluded }
}

export { bound }
