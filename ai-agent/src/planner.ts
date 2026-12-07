// Turns a ranking into a structured mission plan and QNX tool calls. Advisory only.
import type { MissionCommand, OperatingMode } from '../../schemas/ts/index.ts'
import type { RankedZone, Ranking } from './zones.ts'

export interface PlanStep { command: MissionCommand; why: string }

export interface MissionPlan {
  planId: string
  zoneId: string
  rationale: string
  suggestedMode: OperatingMode
  steps: PlanStep[]
}

export function suggestMode(zone: Pick<RankedZone, 'hazardConfidence'>): OperatingMode {
  if (zone.hazardConfidence >= 50) return 'SPHERICAL' // protected transit through unstable debris
  if (zone.hazardConfidence >= 25) return 'ADAPTIVE'  // low clearance or elevated instability
  return 'CRAWLING'
}

export function buildPlan(
  ranking: Ranking, robotId: string, currentMode: OperatingMode, nowMs: number, planNo: number,
): MissionPlan | null {
  const top = ranking.ranked[0]
  if (!top) return null
  const mode = suggestMode(top)
  const planId = `plan-${String(planNo).padStart(3, '0')}`
  let n = 0
  const cmd = (type: MissionCommand['type'], params?: MissionCommand['params']): MissionCommand => ({
    schemaVersion: '1.0', simulated: true, timestampMs: nowMs,
    commandId: `${planId}-c${++n}`, robotId, type, origin: 'AI_AGENT', ...(params ? { params } : {}),
  })

  const steps: PlanStep[] = []
  if (mode !== currentMode) steps.push({ command: cmd('SET_MODE', { mode }), why: `hazard ${top.hazardConfidence}% suggests ${mode}` })
  if (top.hazardConfidence >= 50)
    steps.push({ command: cmd('ENTER_UNSTABLE_ZONE', { target: top.center }), why: 'route crosses unstable debris, needs operator approval' })
  steps.push({ command: cmd('MOVE', { velocity: mode === 'SPHERICAL' ? 0.4 : 0.5, target: top.center }), why: `advance toward ${top.id}` })

  return {
    planId, zoneId: top.id, suggestedMode: mode, steps,
    rationale: `SIMULATED. ${top.id}: survivor ${top.survivorConfidence}% (max 95), hazard ${top.hazardConfidence}%, ` +
      `evidence ${top.evidence.join('+') || 'none'}${top.ignored.length ? `, ignored ${top.ignored.join(',')}` : ''}.`,
  }
}
