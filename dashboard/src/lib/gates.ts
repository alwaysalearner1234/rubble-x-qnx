// Proximity and state gates for consequential actions. Pure functions, unit-tested.
// The agent and the QNX controller enforce their own checks. These only decide which buttons are enabled.
import type { MissionCommand, SurvivorIncident, Telemetry, Vec3 } from './types.ts'
import { ACTION_RANGE_M, dist2d } from '../../../simulator/src/core/scenario.ts'

export type ActionId = 'ENTER_UNSTABLE_ZONE' | 'DELIVER_FIRST_AID' | 'CLEAR_DEBRIS'
export const ACTIONS: readonly ActionId[] = ['ENTER_UNSTABLE_ZONE', 'DELIVER_FIRST_AID', 'CLEAR_DEBRIS']
export const ACTION_LABEL: Record<ActionId, string> = {
  ENTER_UNSTABLE_ZONE: 'Enter unstable zone',
  DELIVER_FIRST_AID: 'Deliver first aid',
  CLEAR_DEBRIS: 'Clear debris D-02',
}
export const ACTION_POD: Partial<Record<ActionId, 'MEDICAL_POD' | 'DEBRIS_GRIPPER_POD'>> = {
  DELIVER_FIRST_AID: 'MEDICAL_POD', CLEAR_DEBRIS: 'DEBRIS_GRIPPER_POD',
}

export interface ActionTarget { id: string; label: string; position: Vec3 }
/** Mouth of the void under the collapsed B2 slab. Entering it is the unstable-zone transit. */
export const ZONE_ENTRY: ActionTarget = { id: 'B2-VOID', label: 'B2 void mouth', position: [4, 0, -4] }
export const DEBRIS_D02: ActionTarget = { id: 'D-02', label: 'Debris D-02', position: [16, 0, 4] }

export interface GateContext {
  incidents: readonly SurvivorIncident[]
  cleared: readonly string[]
  zoneEntered: boolean
  aidDelivered: readonly string[]
}
export interface GateResult { enabled: boolean; reason: string; distanceM: number | null; target: ActionTarget | null }

const isHexapod = (m: Telemetry['operatingMode']): boolean => m === 'CRAWLING' || m === 'ADAPTIVE'

/** The survivor that first aid would go to: the nearest marked incident that has not received aid. */
export function aidTarget(t: Telemetry | null, ctx: GateContext): ActionTarget | null {
  const open = ctx.incidents.filter(i => i.status !== 'SCANNING' && i.status !== 'EXTRACTED' && !ctx.aidDelivered.includes(i.incidentId))
  if (open.length === 0) return null
  const from: Vec3 = t ? [t.pose.x, 0, t.pose.z] : [0, 0, 0]
  const best = [...open].sort((a, b) => dist2d(from, a.position) - dist2d(from, b.position))[0]
  return { id: best.incidentId, label: `Survivor ${best.incidentId}`, position: best.position }
}

export function targetFor(action: ActionId, t: Telemetry | null, ctx: GateContext): ActionTarget | null {
  if (action === 'ENTER_UNSTABLE_ZONE') return ZONE_ENTRY
  if (action === 'CLEAR_DEBRIS') return DEBRIS_D02
  return aidTarget(t, ctx)
}

export function gate(action: ActionId, t: Telemetry | null, ctx: GateContext, rangeM = ACTION_RANGE_M): GateResult {
  const target = targetFor(action, t, ctx)
  const no = (reason: string, distanceM: number | null = null): GateResult => ({ enabled: false, reason, distanceM, target })
  if (!t) return no('No telemetry')
  if (t.controller.state !== 'RUNNING') return no(`Controller ${t.controller.state}`)
  if (!target) return no(action === 'DELIVER_FIRST_AID' ? 'No marked survivor awaiting aid' : 'No target')
  if (action === 'CLEAR_DEBRIS' && ctx.cleared.includes(DEBRIS_D02.id)) return no('D-02 already cleared')
  if (action === 'ENTER_UNSTABLE_ZONE' && ctx.zoneEntered) return no('Zone already entered')
  if (action !== 'ENTER_UNSTABLE_ZONE' && !isHexapod(t.operatingMode)) return no(`Needs hexapod mode, now ${t.operatingMode}`)
  const d = dist2d([t.pose.x, 0, t.pose.z], target.position)
  if (d > rangeM) return no(`${d.toFixed(1)} m from ${target.label}. Needs <= ${rangeM} m`, d)
  return { enabled: true, reason: `${d.toFixed(2)} m from ${target.label}`, distanceM: d, target }
}

export function buildActionCommand(
  action: ActionId, target: ActionTarget, nowMs: number, commandId: string,
): MissionCommand {
  const pod = ACTION_POD[action]
  return {
    schemaVersion: '1.0', simulated: true, timestampMs: Math.max(0, Math.round(nowMs)), commandId, robotId: 'rx-01',
    type: action, origin: 'OPERATOR',
    params: { target: target.position, targetId: target.id, ...(pod ? { pod } : {}) },
  }
}
