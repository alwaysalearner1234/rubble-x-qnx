// Canonical demo scenario "Collapsed Apartment Block" (docs/demo-scenario.md).
// Scene metres [x, y, z]. All values are SIMULATED. No Node imports: the dashboard reuses this file.
import type { Vec3 } from '../../../schemas/ts/index.ts'

export type Vec3Like = readonly number[]
export const ROBOT_ID = 'rx-01'
export const WORLD_BOUNDS = { min: -30, max: 30 } as const
/** A sensor reading older than this is tagged STALE (docs/api-contracts.md). */
export const STALE_AFTER_MS = 3000
/** Proximity needed for first aid delivery and debris clearance. */
export const ACTION_RANGE_M = 1.5

export type SectorId = 'A1' | 'A2' | 'B1' | 'B2' | 'B3' | 'C2'
export type SectorState = 'UNSEARCHED' | 'ACTIVE_SEARCH' | 'HAZARD_BLOCKED' | 'CLEARED'

export interface Sector {
  id: SectorId
  /** [xMin, xMax] */
  x: [number, number]
  /** [zMin, zMax] */
  z: [number, number]
  initialState: SectorState
  note: string
}

export const SECTORS: readonly Sector[] = [
  { id: 'A1', x: [-30, -10], z: [-30, -10], initialState: 'UNSEARCHED', note: 'Open street rubble, easy access' },
  { id: 'A2', x: [-10, 10], z: [-30, -10], initialState: 'CLEARED', note: 'Staging lane' },
  { id: 'B1', x: [-30, -10], z: [-10, 10], initialState: 'HAZARD_BLOCKED', note: 'Leaning wall, instability 7/10' },
  { id: 'B2', x: [-10, 10], z: [-10, 10], initialState: 'UNSEARCHED', note: 'Collapsed slab, void with 0.8 m clearance, Survivor 1' },
  { id: 'B3', x: [10, 30], z: [-10, 10], initialState: 'UNSEARCHED', note: 'Stairwell debris, Survivor 2' },
  { id: 'C2', x: [-10, 10], z: [10, 30], initialState: 'UNSEARCHED', note: 'Rear courtyard, decoy heat source' },
]

export function sectorAt(x: number, z: number): SectorId | null {
  for (const s of SECTORS) {
    if (x >= s.x[0] && x <= s.x[1] && z >= s.z[0] && z <= s.z[1]) return s.id
  }
  return null
}

export const sectorCenter = (id: SectorId): Vec3 => {
  const s = SECTORS.find(v => v.id === id)!
  return [(s.x[0] + s.x[1]) / 2, 0, (s.z[0] + s.z[1]) / 2]
}

export interface HeatSource {
  id: string
  kind: 'SURVIVOR' | 'DECOY'
  position: Vec3
  /** Reading at the source itself. Decay is distance based. */
  peak: { thermalC: number; acousticDb: number; co2ppm: number }
  /** Decay radius per modality in metres. */
  radius: { thermal: number; acoustic: number; co2: number }
  /** Debris that hides this source from thermal imaging until cleared. */
  occludedBy?: string
}

export const AMBIENT = { thermalC: 21, acousticDb: 32, co2ppm: 420 } as const

export const SOURCES: readonly HeatSource[] = [
  {
    id: 'survivor-1', kind: 'SURVIVOR', position: [6, 0, -4],
    peak: { thermalC: 34, acousticDb: 52, co2ppm: 1250 }, radius: { thermal: 9, acoustic: 10, co2: 8 },
  },
  {
    id: 'survivor-2', kind: 'SURVIVOR', position: [18, 0, 4],
    peak: { thermalC: 33, acousticDb: 48, co2ppm: 1200 }, radius: { thermal: 9, acoustic: 10, co2: 8 },
    occludedBy: 'D-02',
  },
  {
    id: 'decoy', kind: 'DECOY', position: [-4, 0, 22],
    peak: { thermalC: 36, acousticDb: AMBIENT.acousticDb, co2ppm: AMBIENT.co2ppm }, radius: { thermal: 8, acoustic: 1, co2: 1 },
  },
]

export interface Obstacle {
  id: string
  /** Circular footprint. */
  center: Vec3
  radius: number
  /** Loose debris can be cleared with human approval. */
  loose?: boolean
  /** Blocks thermal line of sight while it stands. */
  occludes?: boolean
}

export const OBSTACLES: readonly Obstacle[] = [
  { id: 'D-02', center: [16, 0, 4], radius: 1.6, loose: true, occludes: true },
  { id: 'slab-b2', center: [3, 0, -6], radius: 2.2 },
  { id: 'wall-h01', center: [-18, 0, 0], radius: 2.5 },
  { id: 'pile-a1', center: [-20, 0, -18], radius: 2.0 },
  { id: 'pile-c2', center: [4, 0, 18], radius: 2.0 },
]

export interface Hazard {
  id: 'H-01' | 'H-02' | 'H-03' | 'H-04'
  type: 'UNSTABLE_WALL' | 'LOOSE_DEBRIS' | 'AFTERSHOCK' | 'COMMS_DEGRADATION'
  position?: Vec3
  /** Mission time window in ms for timed hazards. */
  startMs?: number
  durationMs?: number
  description: string
}

export const HAZARDS: readonly Hazard[] = [
  { id: 'H-01', type: 'UNSTABLE_WALL', position: [-18, 0, 0], description: 'Instability 7. Entering needs HITL approval. SPHERICAL advised' },
  { id: 'H-02', type: 'LOOSE_DEBRIS', position: [16, 0, 4], description: 'Debris D-02 blocks Survivor 2. Clearing needs HITL and the gripper pod within 1.5 m' },
  { id: 'H-03', type: 'AFTERSHOCK', startMs: 90_000, durationMs: 20_000, description: 'Instability +2 in B2 for 20 s. Raises operator alert' },
  { id: 'H-04', type: 'COMMS_DEGRADATION', startMs: 120_000, durationMs: 10_000, description: 'Link drops for 10 s. Sensors go STALE, watchdog trips SAFE_STOP' },
]

export const H03 = HAZARDS[2]
export const H04 = HAZARDS[3]
export const inWindow = (h: Hazard, tMs: number): boolean =>
  h.startMs !== undefined && h.durationMs !== undefined && tMs >= h.startMs && tMs < h.startMs + h.durationMs

export const SIMULATED_VITALS: Record<string, { heartRateBpm: number; respirationRateBpm: number; conscious: boolean; traumaFlags: string[] }> = {
  'survivor-1': { heartRateBpm: 112, respirationRateBpm: 24, conscious: true, traumaFlags: ['LEG_ENTRAPMENT'] },
  'survivor-2': { heartRateBpm: 96, respirationRateBpm: 18, conscious: true, traumaFlags: [] },
}

export const dist2d = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[2] - b[2])
