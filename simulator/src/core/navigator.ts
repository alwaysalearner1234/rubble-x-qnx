// Waypoint steering on top of the controller's TURN/MOVE commands. Pure, no Node imports.
// The controller only knows velocity and turn rate, so "go to" is a loop of small commands issued from outside.
import type { Telemetry } from '../../../schemas/ts/index.ts'

export interface Steer { turnRate: number; velocity: number; arrived: boolean; distanceM: number; headingErrorRad: number }

const wrap = (a: number): number => {
  let v = a
  while (v > Math.PI) v -= 2 * Math.PI
  while (v < -Math.PI) v += 2 * Math.PI
  return v
}

/** Heading that points from (x, z) to the target, in the controller's convention (x = sin h, z = cos h). */
export const headingTo = (x: number, z: number, tx: number, tz: number): number => Math.atan2(tx - x, tz - z)

export function steer(
  pose: Telemetry['pose'], target: readonly number[], opts: { speed?: number; arriveM?: number; maxTurn?: number } = {},
): Steer {
  const speed = opts.speed ?? 0.8
  const arriveM = opts.arriveM ?? 0.5
  const maxTurn = opts.maxTurn ?? 1.0
  const distanceM = Math.hypot(target[0] - pose.x, target[2] - pose.z)
  const headingErrorRad = wrap(headingTo(pose.x, pose.z, target[0], target[2]) - pose.heading)
  if (distanceM <= arriveM) return { turnRate: 0, velocity: 0, arrived: true, distanceM, headingErrorRad }
  // Rotate in place until roughly aligned, then drive while correcting.
  const aligned = Math.abs(headingErrorRad) < 0.25
  const turnRate = Math.abs(headingErrorRad) < 0.04 ? 0 : Math.sign(headingErrorRad) * Math.min(maxTurn, Math.max(0.2, Math.abs(headingErrorRad)))
  const velocity = aligned ? Math.min(speed, Math.max(0.15, distanceM * 0.5)) : 0
  return { turnRate, velocity, arrived: false, distanceM, headingErrorRad }
}
