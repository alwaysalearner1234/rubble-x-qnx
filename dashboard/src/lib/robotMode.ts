// Pure operating-mode and transformation maths. No React, no DOM.
export type OperatingMode = 'CRAWLING' | 'ADAPTIVE' | 'TRANSFORMING' | 'SPHERICAL'
export type BodyMode = 'EXPLORATION' | 'COMPACT'

export const TRANSFORM_DURATION_MS = 3000

/** Simulated ground speed per mode, m/s. */
export const MODE_SPEED: Record<OperatingMode, number> = {
  CRAWLING: 0.65,
  ADAPTIVE: 0.4,
  TRANSFORMING: 0,
  SPHERICAL: 0.9,
}

/** Turn rate in rad/s. */
export const TURN_RATE = 1.6

export function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min
  return Math.min(max, Math.max(min, n))
}

export function bodyModeFor(mode: OperatingMode): BodyMode {
  return mode === 'ADAPTIVE' ? 'COMPACT' : 'EXPLORATION'
}

export const TRANSFORM_STAGES = [
  { from: 0, to: 20, label: 'Stabilizing Chassis' },
  { from: 20, to: 45, label: 'Folding Six Legs Inward' },
  { from: 45, to: 70, label: 'Stowing Articulated Joints' },
  { from: 70, to: 90, label: 'Closing Segmented Armor Shells' },
  { from: 90, to: 100, label: 'Engaging Mechanical Locks' },
] as const

export function transformStage(progress: number): { index: number; label: string } {
  const p = clamp(progress, 0, 100)
  let index = 0
  if (p >= 90) index = 4
  else if (p >= 70) index = 3
  else if (p >= 45) index = 2
  else if (p >= 20) index = 1
  return { index, label: TRANSFORM_STAGES[index].label }
}

/** Move progress toward target at 100 units per TRANSFORM_DURATION_MS. */
export function advanceTransformation(progress: number, target: number, dtMs: number): number {
  const p = clamp(progress, 0, 100)
  const t = clamp(target, 0, 100)
  const step = (100 / TRANSFORM_DURATION_MS) * (Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0)
  if (p < t) return Math.min(t, p + step)
  if (p > t) return Math.max(t, p - step)
  return p
}

function smooth(x: number): number {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}

export interface TransformFactors {
  settle: number
  legFold: number
  jointStow: number
  shellClose: number
  lock: number
  rise: number
}

/** 0–1 blend factors for each stage. The rig and the HUD both use these. */
export function transformFactors(progress: number): TransformFactors {
  const p = clamp(progress, 0, 100)
  return {
    settle: smooth(p / 20),
    legFold: smooth((p - 20) / 25),
    jointStow: smooth((p - 45) / 25),
    shellClose: smooth((p - 70) / 20),
    lock: smooth((p - 90) / 10),
    rise: smooth((p - 45) / 45),
  }
}
