// The rescue agent: logs its reasoning, sends safe commands, and holds consequential ones for a human.
import type { HitlApproval, MissionCommand } from '../../schemas/ts/index.ts'
import { AuditLog } from './auditLog.ts'
import { HitlGate, isConsequential } from './hitl.ts'

export interface QnxAck { accepted: boolean; reason?: string }

export interface QnxClient {
  send(cmd: MissionCommand): Promise<QnxAck>
  /** Tell the controller about a human decision so it can check approvals independently. */
  notifyApproval(a: HitlApproval): void
}

export type DispatchResult =
  | { status: 'SENT'; ack: QnxAck }
  | { status: 'AWAITING_APPROVAL'; approval: HitlApproval }
  | { status: 'BLOCKED'; reason: string }

export class RescueAgent {
  readonly log: AuditLog
  readonly gate: HitlGate
  #pending = new Map<string, MissionCommand>()

  readonly qnx: QnxClient
  readonly now: () => number

  constructor(qnx: QnxClient, now: () => number, log = new AuditLog(), ttlMs?: number) {
    this.qnx = qnx
    this.now = now
    this.log = log
    this.gate = new HitlGate(log, now, ttlMs)
  }

  async dispatch(cmd: MissionCommand, reasoning: string): Promise<DispatchResult> {
    this.log.append('AI_REASONING', { commandId: cmd.commandId, type: cmd.type, reasoning }, this.now())
    if (!isConsequential(cmd.type)) return this.#send(cmd)
    // The agent never supplies its own approvalId.
    const { approvalId: _ignored, ...bare } = cmd
    const approval = this.gate.request(bare, reasoning)
    this.#pending.set(approval.approvalId, bare)
    return { status: 'AWAITING_APPROVAL', approval }
  }

  async resolve(approvalId: string, decision: 'APPROVED' | 'REJECTED', decidedBy: string, note?: string): Promise<DispatchResult> {
    const approval = this.gate.decide(approvalId, decision, decidedBy, note)
    this.qnx.notifyApproval(approval)
    const cmd = this.#pending.get(approvalId)
    this.#pending.delete(approvalId)
    if (!cmd) return { status: 'BLOCKED', reason: 'no pending command' }
    if (approval.decision !== 'APPROVED') {
      this.log.append('COMMAND_BLOCKED', { commandId: cmd.commandId, reason: approval.decision }, this.now())
      return { status: 'BLOCKED', reason: approval.decision }
    }
    return this.#send({ ...cmd, approvalId })
  }

  async #send(cmd: MissionCommand): Promise<DispatchResult> {
    const ack = await this.qnx.send(cmd)
    this.log.append('COMMAND_SENT', { commandId: cmd.commandId, type: cmd.type, accepted: ack.accepted, reason: ack.reason }, this.now())
    return { status: 'SENT', ack }
  }
}

