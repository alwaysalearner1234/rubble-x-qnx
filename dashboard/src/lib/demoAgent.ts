// Browser-side stand-in for the AI agent service (port 9200), used when the real one is stopped.
// Same rules as ai-agent/src: bounded confidence, zone ranking, plan, and a HITL gate where the AI cannot approve itself.
// Unlike the real agent it keeps no hash-chained audit log. All values are SIMULATED.
import type { ApprovalView, HitlApproval, MissionCommand, MissionPlan, RankingView, SensorReadings, SurvivorIncident, Telemetry } from './types.ts'
import { rankZones, type SectorState, type ZoneInput } from '../../../ai-agent/src/zones.ts'
import { buildPlan } from '../../../ai-agent/src/planner.ts'
import { fuse } from '../../../ai-agent/src/confidence.ts'
import { PRIOR_SURVEY } from '../../../ai-agent/src/survey.ts'
import { SECTORS, dist2d, sectorAt, sectorCenter } from '../../../simulator/src/core/scenario.ts'

const KIND: Record<string, HitlApproval['kind']> = {
  ENTER_UNSTABLE_ZONE: 'ENTER_UNSTABLE_ZONE', DELIVER_FIRST_AID: 'FIRST_AID_DELIVERY', CLEAR_DEBRIS: 'DEBRIS_CLEARANCE',
}
export const isConsequential = (t: string): boolean => t in KIND

export class DemoAgent {
  #live = new Map<string, SensorReadings['readings']>()
  #states = new Map<string, SectorState>(SECTORS.map(s => [s.id, s.initialState]))
  #approvals = new Map<string, ApprovalView>()
  #incidents = new Map<string, SurvivorIncident>()
  #seq = 0
  #planSeq = 0
  #planKey = ''
  readonly ttlMs: number

  constructor(ttlMs = 60_000) { this.ttlMs = ttlMs }

  note(t: Telemetry | null, s: SensorReadings | null): void {
    if (!t || !s || t.controller.state !== 'RUNNING') return
    if (Object.values(s.readings).some(r => r.status === 'STALE')) return
    const sector = sectorAt(t.pose.x, t.pose.z)
    if (!sector) return
    const prev = this.#live.get(sector)
    if (!prev || fuse(s.readings).survivorConfidence >= fuse(prev).survivorConfidence) this.#live.set(sector, s.readings)
    if (this.#states.get(sector) === 'UNSEARCHED') this.#states.set(sector, 'ACTIVE_SEARCH')
  }

  #zones(t: Telemetry | null): ZoneInput[] {
    const from = t ? [t.pose.x, 0, t.pose.z] : [0, 0, 0]
    return SECTORS.map(s => ({
      id: s.id, state: this.#states.get(s.id) ?? s.initialState, center: sectorCenter(s.id),
      readings: this.#live.get(s.id) ?? PRIOR_SURVEY[s.id], distanceM: dist2d(from, sectorCenter(s.id)),
    }))
  }

  #aftershock = new Map<string, number>()
  /** Same rule as the agent service: an active aftershock lifts the sector's hazard score to >= 60% (max 95). */
  reportAftershock(sectorId: string, untilMs: number): void { this.#aftershock.set(sectorId, untilMs) }

  ranking(t: Telemetry | null, nowMs = Infinity): RankingView {
    const r = rankZones(this.#zones(t))
    const ranked = r.ranked.map(z => {
      const until = this.#aftershock.get(z.id)
      if (until === undefined || until <= nowMs || z.hazardConfidence >= 60) return z
      return { ...z, hazardConfidence: 60, priority: Math.round((z.priority - 0.25 * (60 - z.hazardConfidence)) * 10) / 10 }
    })
    ranked.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
    return { ranked, excluded: r.excluded }
  }

  plan(t: Telemetry | null, nowMs: number): MissionPlan | null {
    const ranking = this.ranking(t, nowMs)
    const mode = t?.operatingMode ?? 'CRAWLING'
    const key = `${ranking.ranked[0]?.id}|${mode}`
    if (key !== this.#planKey) { this.#planKey = key; this.#planSeq++ }
    return buildPlan(ranking, t?.robotId ?? 'rx-01', mode, nowMs, Math.max(1, this.#planSeq))
  }

  addIncident(i: SurvivorIncident): void { this.#incidents.set(i.incidentId, i) }
  incidents(): SurvivorIncident[] { return [...this.#incidents.values()] }
  approvals(): ApprovalView[] { return [...this.#approvals.values()] }

  /** Holds a consequential command as PENDING. Never approves it. */
  request(cmd: MissionCommand, reasoning: string, nowMs: number): HitlApproval {
    const kind = KIND[cmd.type]
    if (!kind) throw new Error(`${cmd.type} does not need approval`)
    if (!reasoning.trim()) throw new Error('reasoning is required')
    const { approvalId: _drop, ...bare } = cmd
    const approval: HitlApproval = {
      schemaVersion: '1.0', simulated: true, timestampMs: Math.round(nowMs),
      approvalId: `apr-${String(++this.#seq).padStart(4, '0')}`, commandId: cmd.commandId, kind, decision: 'PENDING', reasoning,
    }
    this.#approvals.set(approval.approvalId, { approval, command: bare })
    return approval
  }

  decide(id: string, decision: 'APPROVED' | 'REJECTED', decidedBy: string, nowMs: number, note?: string): ApprovalView {
    const cur = this.#approvals.get(id)
    if (!cur) throw new Error(`unknown approval ${id}`)
    if (cur.approval.decision !== 'PENDING') throw new Error(`approval ${id} is already ${cur.approval.decision}`)
    if (!decidedBy.trim()) throw new Error('decidedBy is required')
    const t = Math.round(nowMs)
    const expired = t - cur.approval.timestampMs > this.ttlMs
    const approval: HitlApproval = expired
      ? { ...cur.approval, timestampMs: t, decision: 'EXPIRED' }
      : { ...cur.approval, timestampMs: t, decision, decidedBy, decidedAtMs: t, ...(note ? { note } : {}) }
    const next = { approval, command: cur.command }
    this.#approvals.set(id, next)
    return next
  }
}
