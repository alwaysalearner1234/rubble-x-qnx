// Human-in-the-loop gate. Consequential commands are never forwarded without an APPROVED decision
// that belongs to that exact command. The AI cannot approve its own request.

import type {
  CommandType,
  HitlApproval,
  MissionCommand,
} from '../../schemas/ts/index.ts'

import { AuditLog } from './auditLog.ts'

export type ApprovalKind = HitlApproval['kind']

export const APPROVAL_KIND: Partial<Record<CommandType, ApprovalKind>> = {
  ENTER_UNSTABLE_ZONE: 'ENTER_UNSTABLE_ZONE',
  DELIVER_FIRST_AID: 'FIRST_AID_DELIVERY',
  CLEAR_DEBRIS: 'DEBRIS_CLEARANCE',
}

export const isConsequential = (t: CommandType): boolean =>
  t in APPROVAL_KIND

export class HitlGate {
  #approvals = new Map<string, HitlApproval>()
  #requestedAt = new Map<string, number>()
  #seq = 0

  readonly log: AuditLog
  readonly now: () => number
  readonly ttlMs: number

  constructor(log: AuditLog, now: () => number, ttlMs = 60_000) {
    this.log = log
    this.now = now
    this.ttlMs = ttlMs
  }

  request(cmd: MissionCommand, reasoning: string): HitlApproval {
    const kind = APPROVAL_KIND[cmd.type]

    if (!kind) {
      throw new Error(`${cmd.type} does not need approval`)
    }

    if (!reasoning.trim()) {
      throw new Error('reasoning is required')
    }

    const approval: HitlApproval = {
      schemaVersion: '1.0',
      simulated: true,
      timestampMs: this.now(),
      approvalId: `apr-${String(++this.#seq).padStart(4, '0')}`,
      commandId: cmd.commandId,
      kind,
      decision: 'PENDING',
      reasoning,
    }

    this.#approvals.set(approval.approvalId, approval)
    this.#requestedAt.set(approval.approvalId, this.now())

    this.log.append('HITL_REQUESTED', approval, this.now())

    return approval
  }

  /**
   * Records a human decision.
   * A decided or expired approval is final.
   */
  decide(
    approvalId: string,
    decision: 'APPROVED' | 'REJECTED',
    decidedBy: string,
    note?: string,
  ): HitlApproval {
    const cur = this.#approvals.get(approvalId)

    if (!cur) {
      throw new Error(`unknown approval ${approvalId}`)
    }

    if (cur.decision !== 'PENDING') {
      throw new Error(
        `approval ${approvalId} is already ${cur.decision}`,
      )
    }

    if (!decidedBy.trim()) {
      throw new Error('decidedBy is required')
    }

    const t = this.now()

    const expired =
      t - (this.#requestedAt.get(approvalId) ?? 0) > this.ttlMs

    const next: HitlApproval = expired
      ? {
          ...cur,
          timestampMs: t,
          decision: 'EXPIRED',
        }
      : {
          ...cur,
          timestampMs: t,
          decision,
          decidedBy,
          decidedAtMs: t,
          ...(note ? { note } : {}),
        }

    this.#approvals.set(approvalId, next)
    this.log.append('HUMAN_DECISION', next, t)

    return next
  }

  get(approvalId: string): HitlApproval | undefined {
    return this.#approvals.get(approvalId)
  }

  list(): readonly HitlApproval[] {
    return [...this.#approvals.values()]
  }
}