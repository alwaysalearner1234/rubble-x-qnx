import { test } from 'node:test'
import assert from 'node:assert/strict'

import type {
  HitlApproval,
  MissionCommand,
  SensorReadings,
} from '../../schemas/ts/index.ts'

import { fuse, bound, MAX_CONFIDENCE } from '../src/confidence.ts'
import { rankZones } from '../src/zones.ts'
import { AuditLog, verifyChain } from '../src/auditLog.ts'
import { RescueAgent, type QnxClient } from '../src/agent.ts'
import { buildPlan } from '../src/planner.ts'

type Readings = SensorReadings['readings']

function rd(
  thermal: number,
  acoustic: number,
  co2: number,
  lidar = 3,
  instability = 0,
  status: 'ACTIVE' | 'STALE' = 'ACTIVE',
): Readings {
  return {
    thermal: { value: thermal, unit: 'degC', status, updatedAtMs: 0 },
    acoustic: { value: acoustic, unit: 'dB', status, updatedAtMs: 0 },
    co2: { value: co2, unit: 'ppm', status, updatedAtMs: 0 },
    lidar: { value: lidar, unit: 'm', status, updatedAtMs: 0 },
    instability: { value: instability, unit: 'index', status, updatedAtMs: 0 },
  }
}

function command(
  type: MissionCommand['type'],
  id = 'c1',
  extra: Partial<MissionCommand> = {},
): MissionCommand {
  return {
    schemaVersion: '1.0',
    simulated: true,
    timestampMs: 0,
    commandId: id,
    robotId: 'rx-01',
    type,
    origin: 'AI_AGENT',
    ...extra,
  }
}

function harness(ttl = 60_000) {
  const sent: MissionCommand[] = []
  const notified: HitlApproval[] = []
  let currentTime = 1000

  const qnx: QnxClient = {
    async send(cmd) {
      sent.push(cmd)
      return { accepted: true }
    },

    notifyApproval(approval) {
      notified.push(approval)
    },
  }

  const agent = new RescueAgent(
    qnx,
    () => currentTime,
    new AuditLog(),
    ttl,
  )

  return {
    agent,
    sent,
    notified,
    advance: (ms: number) => {
      currentTime += ms
    },
  }
}

test('confidence never exceeds 95 or goes below 0', () => {
  const extremes = [
    -1e9, -1, 0, 20, 36, 1000, 1e9,
    Infinity, -Infinity, NaN,
  ]

  for (const thermal of extremes) {
    for (const acoustic of extremes) {
      for (const co2 of extremes) {
        for (const lidar of [-5, 0, 0.5, 10, NaN]) {
          const result = fuse(rd(thermal, acoustic, co2, lidar, 9))

          for (const value of [
            result.survivorConfidence,
            result.hazardConfidence,
          ]) {
            assert.ok(
              Number.isInteger(value) && value >= 0 && value <= MAX_CONFIDENCE,
              `Confidence out of range: ${value}`,
            )
          }
        }
      }
    }
  }

  assert.equal(bound(100), 95)
  assert.equal(bound(1e9), 95)
  assert.equal(bound(NaN), 0)
  assert.equal(bound(-3), 0)
})

test('perfect agreement scores 95, not 100', () => {
  assert.equal(fuse(rd(37, 70, 2000)).survivorConfidence, 95)
})

test('more agreeing evidence produces higher confidence', () => {
  const one = fuse(rd(36, 30, 400)).survivorConfidence
  const two = fuse(rd(36, 60, 400)).survivorConfidence
  const three = fuse(rd(36, 60, 1500)).survivorConfidence

  assert.ok(one < two)
  assert.ok(two < three)
})

test('stale sensors are ignored', () => {
  const live = fuse(rd(36, 60, 1500))
  const stale = fuse(rd(36, 60, 1500, 3, 0, 'STALE'))

  assert.ok(stale.survivorConfidence < live.survivorConfidence)
  assert.equal(stale.survivorConfidence, 0)
  assert.ok(stale.ignored.includes('thermal'))
  assert.equal(fuse(undefined).survivorConfidence, 0)
})

test('zones are ranked by priority', () => {
  const result = rankZones([
    {
      id: 'A1',
      state: 'UNSEARCHED',
      center: [0, 0, 0],
      readings: rd(25, 30, 400),
      distanceM: 5,
    },
    {
      id: 'B2',
      state: 'UNSEARCHED',
      center: [6, 0, -4],
      readings: rd(35, 55, 1300),
      distanceM: 8,
    },
    {
      id: 'B1',
      state: 'HAZARD_BLOCKED',
      center: [-20, 0, 0],
      readings: rd(36, 60, 1500),
      distanceM: 3,
    },
    {
      id: 'A2',
      state: 'CLEARED',
      center: [0, 0, -20],
      distanceM: 1,
    },
    {
      id: 'C2',
      state: 'UNSEARCHED',
      center: [0, 0, 20],
      distanceM: 4,
    },
  ])

  assert.deepEqual(
    result.ranked.map(zone => zone.id),
    ['B2', 'C2', 'A1'],
  )

  assert.deepEqual(
    result.excluded.map(zone => zone.id).sort(),
    ['A2', 'B1'],
  )
})

test('audit log is append-only and tamper-evident', () => {
  const log = new AuditLog()

  log.append('AI_REASONING', { a: 1 }, 1)
  log.append('HUMAN_DECISION', { b: { c: 2 } }, 2)

  const entries = log.entries()

  assert.ok(verifyChain(entries))
  assert.ok(Object.isFrozen(entries[0]))
  assert.ok(Object.isFrozen(entries[1].payload))

  assert.throws(() => {
    ;(entries[0] as { seq: number }).seq = 9
  }, TypeError)

  assert.equal(
    (log as unknown as { update?: unknown }).update,
    undefined,
  )

  const forged = structuredClone(entries) as unknown as Array<{
    payload: { a: number }
  }>

  forged[0].payload.a = 2

  assert.equal(verifyChain(forged as never), false)
  assert.equal(verifyChain([entries[1]]), false)
})

test('safe commands are sent immediately', async () => {
  const h = harness()

  const result = await h.agent.dispatch(
    command('MOVE', 'm1', { params: { velocity: 0.5 } }),
    'advance',
  )

  assert.equal(result.status, 'SENT')
  assert.equal(h.sent.length, 1)
})

for (const type of [
  'ENTER_UNSTABLE_ZONE',
  'DELIVER_FIRST_AID',
  'CLEAR_DEBRIS',
] as const) {
  test(`${type} requires human approval`, async () => {
    const h = harness()

    const result = await h.agent.dispatch(
      command(type),
      'human approval required',
    )

    assert.equal(result.status, 'AWAITING_APPROVAL')
    assert.equal(h.sent.length, 0)

    if (result.status !== 'AWAITING_APPROVAL') return

    const completed = await h.agent.resolve(
      result.approval.approvalId,
      'APPROVED',
      'operator-1',
    )

    assert.equal(completed.status, 'SENT')
    assert.equal(h.sent[0].approvalId, result.approval.approvalId)
    assert.equal(h.notified[0].decision, 'APPROVED')
    assert.equal(h.notified[0].decidedBy, 'operator-1')
  })
}

test('rejected approval blocks the command', async () => {
  const h = harness()

  const result = await h.agent.dispatch(
    command('CLEAR_DEBRIS'),
    'human approval required',
  )

  assert.equal(result.status, 'AWAITING_APPROVAL')

  if (result.status !== 'AWAITING_APPROVAL') return

  const completed = await h.agent.resolve(
    result.approval.approvalId,
    'REJECTED',
    'operator-1',
    'too risky',
  )

  assert.deepEqual(completed, {
    status: 'BLOCKED',
    reason: 'REJECTED',
  })

  assert.equal(h.sent.length, 0)
})

test('expired approval blocks the command', async () => {
  const h = harness(1000)

  const result = await h.agent.dispatch(
    command('CLEAR_DEBRIS'),
    'human approval required',
  )

  assert.equal(result.status, 'AWAITING_APPROVAL')

  if (result.status !== 'AWAITING_APPROVAL') return

  h.advance(5000)

  const completed = await h.agent.resolve(
    result.approval.approvalId,
    'APPROVED',
    'operator-1',
  )

  assert.deepEqual(completed, {
    status: 'BLOCKED',
    reason: 'EXPIRED',
  })

  assert.equal(h.sent.length, 0)
})

test('agent cannot approve its own request or reuse a decision', async () => {
  const h = harness()

  const result = await h.agent.dispatch(
    command('CLEAR_DEBRIS', 'c9', { approvalId: 'self-approved' }),
    'human approval required',
  )

  assert.equal(result.status, 'AWAITING_APPROVAL')

  if (result.status !== 'AWAITING_APPROVAL') return

  assert.equal(h.sent.length, 0)

  await assert.rejects(
    h.agent.resolve(result.approval.approvalId, 'APPROVED', '  '),
    /decidedBy/,
  )

  await h.agent.resolve(
    result.approval.approvalId,
    'APPROVED',
    'operator-1',
  )

  assert.equal(h.sent[0].approvalId, result.approval.approvalId)

  await assert.rejects(
    h.agent.resolve(
      result.approval.approvalId,
      'APPROVED',
      'operator-2',
    ),
    /already APPROVED/,
  )

  assert.equal(h.sent.length, 1)
})

test('reasoning and human decisions are logged in a valid chain', async () => {
  const h = harness()

  const result = await h.agent.dispatch(
    command('CLEAR_DEBRIS'),
    'debris blocks survivor 2',
  )

  assert.equal(result.status, 'AWAITING_APPROVAL')

  if (result.status !== 'AWAITING_APPROVAL') return

  await h.agent.resolve(
    result.approval.approvalId,
    'APPROVED',
    'operator-1',
  )

  const entries = h.agent.log.entries()

  assert.deepEqual(
    entries.map(entry => entry.kind),
    [
      'AI_REASONING',
      'HITL_REQUESTED',
      'HUMAN_DECISION',
      'COMMAND_SENT',
    ],
  )

  assert.ok(verifyChain(entries))
})

test('hazardous zone produces a SPHERICAL plan with an approval-gated step', () => {
  const ranking = rankZones([
    {
      id: 'B2',
      state: 'UNSEARCHED',
      center: [6, 0, -4],
      readings: rd(36, 60, 1500, 0.5, 9),
      distanceM: 5,
    },
  ])

  const plan = buildPlan(
    ranking,
    'rx-01',
    'CRAWLING',
    0,
    1,
  )

  assert.ok(plan)

  if (!plan) return

  assert.equal(plan.suggestedMode, 'SPHERICAL')

  assert.deepEqual(
    plan.steps.map(step => step.command.type),
    ['SET_MODE', 'ENTER_UNSTABLE_ZONE', 'MOVE'],
  )

  assert.ok(plan.rationale.startsWith('SIMULATED'))

  assert.equal(
    buildPlan(
      { ranked: [], excluded: [] },
      'rx-01',
      'CRAWLING',
      0,
      2,
    ),
    null,
  )
})