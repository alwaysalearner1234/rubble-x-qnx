// Append-only, hash-chained audit log for AI reasoning and human approval decisions.
// There is no update or delete API. Entries are deep-frozen, and verify() detects tampering of a copy.
import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'

export type LogKind = 'AI_REASONING' | 'HITL_REQUESTED' | 'HUMAN_DECISION' | 'COMMAND_SENT' | 'COMMAND_BLOCKED'

export interface LogEntry {
  readonly seq: number
  readonly timestampMs: number
  readonly kind: LogKind
  readonly payload: unknown
  readonly prevHash: string
  readonly hash: string
}

const GENESIS = '0'.repeat(64)

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o)
    for (const v of Object.values(o as object)) deepFreeze(v)
  }
  return o
}

function digest(seq: number, ts: number, kind: string, payload: unknown, prev: string): string {
  return createHash('sha256').update(JSON.stringify([seq, ts, kind, payload, prev])).digest('hex')
}

export class AuditLog {
  #entries: LogEntry[] = []
  readonly #file?: string

  /** @param file optional JSONL path. Lines are only ever appended. */
  constructor(file?: string) { this.#file = file }

  append(kind: LogKind, payload: unknown, timestampMs: number): LogEntry {
    const seq = this.#entries.length
    const prevHash = seq === 0 ? GENESIS : this.#entries[seq - 1].hash
    const frozen = deepFreeze(structuredClone(payload))
    const entry: LogEntry = deepFreeze({
      seq, timestampMs, kind, payload: frozen, prevHash, hash: digest(seq, timestampMs, kind, frozen, prevHash),
    })
    this.#entries.push(entry)
    if (this.#file) appendFileSync(this.#file, JSON.stringify(entry) + '\n')
    return entry
  }

  entries(): readonly LogEntry[] { return [...this.#entries] }
}

/** True when the chain is intact: sequential, linked, and every hash matches its content. */
export function verifyChain(entries: readonly LogEntry[]): boolean {
  let prev = GENESIS
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    if (e.seq !== i || e.prevHash !== prev) return false
    if (e.hash !== digest(e.seq, e.timestampMs, e.kind, e.payload, e.prevHash)) return false
    prev = e.hash
  }
  return true
}
