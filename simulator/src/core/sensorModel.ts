
// Multi-modal sensor model. Pure functions, no Node imports. Every value is SIMULATED and illustrative.
// Adapted from rubble-x `src/sensors/sensorModel.ts`: distance decay, occlusion and a small deterministic wobble.

import type {
  SensorReadings,
  SensorStatus,
} from '../../../schemas/ts/index.ts'

import {
  AMBIENT,
  H03,
  OBSTACLES,
  SOURCES,
  dist2d,
  inWindow,
  sectorAt,
  type HeatSource,
  type Vec3Like,
} from './scenario.ts'

export interface SensorWorld {
  /** Obstacle ids already cleared by an approved CLEAR_DEBRIS. */
  clearedObstacles: readonly string[]

  /** Mission time in ms. Drives the aftershock window and the wobble. */
  missionMs: number

  /** Wobble amplitude multiplier. 0 gives exact values for tests. */
  noise?: number
}

export const MAX_LIDAR_M = 12

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v))

/** Smooth distance decay: 1 at the source, 0 at `radius` and beyond. */
export function decay(distanceM: number, radiusM: number): number {
  if (!Number.isFinite(distanceM) || radiusM <= 0) return 0

  return Math.pow(Math.max(0, 1 - distanceM / radiusM), 1.5)
}

/** True when a standing, occluding obstacle blocks the straight line from the robot to the source. */
export function isOccluded(
  pos: Vec3Like,
  source: HeatSource,
  cleared: readonly string[],
): boolean {
  if (!source.occludedBy || cleared.includes(source.occludedBy)) {
    return false
  }

  const ob = OBSTACLES.find(o => o.id === source.occludedBy)

  if (!ob) return false

  // Distance from the obstacle centre to the segment robot -> source (ground plane).
  const ax = pos[0]
  const az = pos[2]
  const bx = source.position[0]
  const bz = source.position[2]

  const dx = bx - ax
  const dz = bz - az

  const len2 = dx * dx + dz * dz

  const t =
    len2 === 0
      ? 0
      : clamp(
          ((ob.center[0] - ax) * dx +
            (ob.center[2] - az) * dz) /
            len2,
          0,
          1,
        )

  const px = ax + t * dx
  const pz = az + t * dz

  const hit =
    Math.hypot(ob.center[0] - px, ob.center[2] - pz) <
    ob.radius

  // Standing beside the obstacle or past it (closer to the source than the obstacle) is not occluded.
  const robotToSource = Math.hypot(dx, dz)

  const obstacleToSource = Math.hypot(
    ob.center[0] - bx,
    ob.center[2] - bz,
  )

  return hit && robotToSource > obstacleToSource
}

export interface ModalValues {
  thermalC: number
  acousticDb: number
  co2ppm: number
}

/** Raw modality values at a position, before status tagging. */
export function modalValues(
  pos: Vec3Like,
  world: SensorWorld,
): ModalValues {
  const n = world.noise ?? 1
  const t = world.missionMs

  // Explicit number annotations prevent literal-type inference from AMBIENT constants.
  let thermal: number = AMBIENT.thermalC
  let acoustic: number = AMBIENT.acousticDb
  let co2: number = AMBIENT.co2ppm

  for (const s of SOURCES) {
    const d = dist2d(pos, s.position)

    const thermalGain = isOccluded(
      pos,
      s,
      world.clearedObstacles,
    )
      ? 0
      : 1

    thermal = Math.max(
      thermal,
      AMBIENT.thermalC +
        (s.peak.thermalC - AMBIENT.thermalC) *
          decay(d, s.radius.thermal) *
          thermalGain,
    )

    // Debris muffles sound and gas a little but does not block them.
    const partial = isOccluded(
      pos,
      s,
      world.clearedObstacles,
    )
      ? 0.75
      : 1

    acoustic = Math.max(
      acoustic,
      AMBIENT.acousticDb +
        (s.peak.acousticDb - AMBIENT.acousticDb) *
          decay(d, s.radius.acoustic) *
          partial,
    )

    co2 = Math.max(
      co2,
      AMBIENT.co2ppm +
        (s.peak.co2ppm - AMBIENT.co2ppm) *
          decay(d, s.radius.co2) *
          partial,
    )
  }

  return {
    thermalC: round(
      thermal + n * 0.2 * Math.sin(t / 700),
      1,
    ),

    acousticDb: round(
      acoustic + n * 1.0 * Math.sin(t / 430 + 1),
      0,
    ),

    co2ppm: round(
      co2 + n * 15 * Math.sin(t / 910 + 2),
      0,
    ),
  }
}

/** Distance in metres to the nearest standing obstacle edge, capped at MAX_LIDAR_M. */
export function lidarRange(
  pos: Vec3Like,
  cleared: readonly string[],
): number {
  let min = MAX_LIDAR_M

  for (const o of OBSTACLES) {
    if (cleared.includes(o.id)) continue

    min = Math.min(
      min,
      Math.max(0, dist2d(pos, o.center) - o.radius),
    )
  }

  return round(min, 2)
}

/** Structural instability index 0-10. Rises near the unstable wall, plus the H-03 aftershock inside B2. */
export function instabilityIndex(
  pos: Vec3Like,
  world: SensorWorld,
): number {
  const n = world.noise ?? 1

  const wall = OBSTACLES.find(o => o.id === 'wall-h01')!

  const edge = Math.max(
    0,
    dist2d(pos, wall.center) - wall.radius,
  )

  let v = 0.8 + 6.2 * decay(edge, 9)

  if (
    inWindow(H03, world.missionMs) &&
    sectorAt(pos[0], pos[2]) === 'B2'
  ) {
    v += 2
  }

  v += n * 0.2 * Math.sin(world.missionMs / 800)

  return round(clamp(v, 0, 10), 1)
}

export const statusFor = {
  thermal: (v: number): SensorStatus =>
    v >= 30 ? 'SIGNAL' : 'ACTIVE',

  acoustic: (v: number): SensorStatus =>
    v >= 50 ? 'PATTERN' : 'ACTIVE',

  co2: (v: number): SensorStatus =>
    v >= 1000 ? 'WARNING' : 'ACTIVE',

  lidar: (v: number): SensorStatus =>
    v < 1 ? 'WARNING' : 'ACTIVE',

  instability: (v: number): SensorStatus =>
    v > 5 ? 'WARNING' : 'ACTIVE',
}

/** Fresh readings for a position. Every modality is stamped with `updatedAtMs`. */
export function computeReadings(
  pos: Vec3Like,
  world: SensorWorld,
): SensorReadings['readings'] {
  const m = modalValues(pos, world)
  const lidar = lidarRange(pos, world.clearedObstacles)
  const inst = instabilityIndex(pos, world)
  const at = Math.max(0, Math.round(world.missionMs))

  return {
    thermal: {
      value: m.thermalC,
      unit: 'degC',
      status: statusFor.thermal(m.thermalC),
      updatedAtMs: at,
    },

    acoustic: {
      value: m.acousticDb,
      unit: 'dB',
      status: statusFor.acoustic(m.acousticDb),
      updatedAtMs: at,
    },

    co2: {
      value: m.co2ppm,
      unit: 'ppm',
      status: statusFor.co2(m.co2ppm),
      updatedAtMs: at,
    },

    lidar: {
      value: lidar,
      unit: 'm',
      status: statusFor.lidar(lidar),
      updatedAtMs: at,
    },

    instability: {
      value: inst,
      unit: 'index',
      status: statusFor.instability(inst),
      updatedAtMs: at,
    },
  }
}

/** Keeps the last values and timestamps but tags every modality STALE. Idempotent. */
export function markStale(
  last: SensorReadings['readings'],
): SensorReadings['readings'] {
  return {
    thermal: {
      ...last.thermal,
      status: 'STALE',
    },

    acoustic: {
      ...last.acoustic,
      status: 'STALE',
    },

    co2: {
      ...last.co2,
      status: 'STALE',
    },

    lidar: {
      ...last.lidar,
      status: 'STALE',
    },

    ...(last.instability
      ? {
          instability: {
            ...last.instability,
            status: 'STALE' as const,
          },
        }
      : {}),
  }
}

function round(v: number, digits: number): number {
  const f = 10 ** digits
  return Math.round(v * f) / f
}
