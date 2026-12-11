import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { cmd, deploy, makeWorld } from './helpers.ts'

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false })
const schema = (n: string): ReturnType<typeof ajv.compile> => ajv.compile(JSON.parse(readFileSync(new URL(`../../schemas/${n}.schema.json`, import.meta.url), 'utf8')))
const isHitl = schema('hitl_approval')
const isIncident = schema('survivor_incident')

const incident = (over: Record<string, unknown> = {}) => ({
  schemaVersion: '1.0', simulated: true, timestampMs: 1000, incidentId: 'inc-1', status: 'SIGNAL_MARKED',
  position: [6, 0, -4], sectorId: 'B2', confidence: 88, evidence: ['THERMAL', 'ACOUSTIC', 'CO2'], ...over,
})

test('GET /health reports the QNX link and a valid audit chain', async () => {
  const w = await makeWorld()
  try {
    const r = await w.get('/health')
    assert.equal(r.status, 200)
    assert.equal(r.body.service, 'ai-agent')
    assert.equal(r.body.simulated, true)
    assert.equal(r.body.qnx.connected, true)
    assert.equal(r.body.auditChainValid, true)
  } finally { await w.close() }
})

test('POST /incidents validates, stores and forwards a marked survivor to Medical 9300 and Rescue Ops 9400', async () => {
  const w = await makeWorld()
  try {
    const r = await w.post('/incidents', incident())
    assert.equal(r.status, 201)
    assert.ok(isIncident(r.body.incidents[0]))
    assert.deepEqual(r.body.forwarded['inc-1'], { medical: { ok: true, status: 201 }, rescueOps: { ok: true, status: 201 } })
    assert.equal(w.medical.received.length, 1)
    assert.equal(w.ops.received.length, 1)
    assert.equal(w.medical.received[0].path, '/incidents')
    assert.equal(w.ops.received[0].body.incidentId, 'inc-1')
    // Idempotent: the same status is not forwarded twice.
    await w.post('/incidents', incident())
    assert.equal(w.medical.received.length, 1)
    // A status change is forwarded again.
    await w.post('/incidents', incident({ status: 'CONFIRMED', confirmedByOperator: true }))
    assert.equal(w.ops.received.length, 2)
    assert.equal((await w.get('/incidents')).body.incidents.length, 1)
  } finally { await w.close() }
})

test('POST /incidents does not forward a SCANNING incident', async () => {
  const w = await makeWorld()
  try {
    const r = await w.post('/incidents', incident({ status: 'SCANNING', confidence: 20 }))
    assert.equal(r.status, 201)
    assert.deepEqual(r.body.forwarded, {})
    assert.equal(w.medical.received.length + w.ops.received.length, 0)
  } finally { await w.close() }
})

test('POST /incidents rejects schema violations: confidence 100, not simulated, extra fields', async () => {
  const w = await makeWorld()
  try {
    for (const bad of [incident({ confidence: 100 }), incident({ simulated: false }), incident({ extra: 1 }), incident({ position: [1, 2] })]) {
      const r = await w.post('/incidents', bad)
      assert.equal(r.status, 400)
      assert.ok(r.body.errors.length > 0)
    }
    const r = await fetch(w.base + '/incidents', { method: 'POST', body: '{nope' })
    assert.equal(r.status, 400)
    assert.equal((await w.post('/incidents', {})).status, 400)
    assert.equal(w.medical.received.length + w.ops.received.length, 0)
  } finally { await w.close() }
})

test('POST /incidents survives an unreachable downstream service and reports it', async () => {
  const w = await makeWorld({ opsStatus: 500 })
  try {
    const r = await w.post('/incidents', incident())
    assert.equal(r.status, 201)
    assert.equal(r.body.forwarded['inc-1'].medical.ok, true)
    assert.equal(r.body.forwarded['inc-1'].rescueOps.ok, false)
  } finally { await w.close() }
})

test('POST /incidents ingests a camera snapshot (capped at 95%) and a sensor snapshot with fusion', async () => {
  const w = await makeWorld()
  try {
    const camera = { cameraId: 'cam-1', frameId: 'f-7', timestampMs: 5000, detections: [
      { type: 'PERSON', confidence: 1, position: [6, 0, -4] }, { type: 'OBSTACLE', confidence: 0.9, position: [3, 0, 3] }] }
    const sensors = { schemaVersion: '1.0', simulated: true, timestampMs: 5000, robotId: 'rx-01', readings: {
      thermal: { value: 34, unit: 'degC', status: 'SIGNAL', updatedAtMs: 5000 }, acoustic: { value: 52, unit: 'dB', status: 'PATTERN', updatedAtMs: 5000 },
      co2: { value: 1250, unit: 'ppm', status: 'WARNING', updatedAtMs: 5000 }, lidar: { value: 3, unit: 'm', status: 'ACTIVE', updatedAtMs: 5000 } } }
    const r = await w.post('/incidents', { camera, sensors })
    assert.equal(r.status, 201)
    assert.equal(r.body.incidents.length, 1)
    assert.equal(r.body.incidents[0].confidence, 95)
    assert.deepEqual(r.body.incidents[0].evidence, ['OPTICAL'])
    assert.ok(r.body.fusion.survivorConfidence > 60 && r.body.fusion.survivorConfidence <= 95)
    assert.equal(w.medical.received.length, 1)
    const bad = await w.post('/incidents', { camera: { cameraId: '' }, sensors })
    assert.equal(bad.status, 400)
    const badSensors = await w.post('/incidents', { sensors: { ...sensors, simulated: false } })
    assert.equal(badSensors.status, 400)
  } finally { await w.close() }
})

test('POST /approvals holds a consequential command and PATCH /approvals/:id APPROVED sends it to QNX', async () => {
  const w = await makeWorld()
  try {
    await deploy(w)
    const command = cmd('ENTER_UNSTABLE_ZONE', { params: { target: [0, 0, 0] } })
    const created = await w.post('/approvals', { command, reasoning: 'H-03 aftershock: SPHERICAL transit advised' })
    assert.equal(created.status, 201)
    assert.ok(isHitl(created.body), JSON.stringify(isHitl.errors))
    assert.equal(created.body.decision, 'PENDING')
    assert.equal(created.body.kind, 'ENTER_UNSTABLE_ZONE')
    const id = created.body.approvalId
    const pending = await w.get('/approvals?status=pending')
    assert.equal(pending.body.approvals.length, 1)
    assert.equal(pending.body.approvals[0].command.commandId, command.commandId)

    const done = await w.patch(`/approvals/${id}`, { decision: 'APPROVED', decidedBy: 'operator-1', note: 'go' })
    assert.equal(done.status, 200)
    assert.ok(isHitl(done.body.approval))
    assert.equal(done.body.approval.decision, 'APPROVED')
    assert.equal(done.body.dispatch.status, 'SENT')
    assert.equal(done.body.dispatch.ack.accepted, true)
    assert.equal((await w.get('/approvals?status=pending')).body.approvals.length, 0)
    // Decisions are final.
    assert.equal((await w.patch(`/approvals/${id}`, { decision: 'REJECTED', decidedBy: 'operator-2' })).status, 409)
  } finally { await w.close() }
})

test('PATCH /approvals/:id REJECTED blocks the command and the controller never sees it', async () => {
  const w = await makeWorld()
  try {
    await deploy(w)
    const command = cmd('ENTER_UNSTABLE_ZONE', { params: { target: [0, 0, 0] } })
    const id = (await w.post('/approvals', { command, reasoning: 'route crosses B1' })).body.approvalId
    const r = await w.patch(`/approvals/${id}`, { decision: 'REJECTED', decidedBy: 'operator-1' })
    assert.equal(r.status, 200)
    assert.equal(r.body.approval.decision, 'REJECTED')
    assert.deepEqual(r.body.dispatch, { status: 'BLOCKED', reason: 'REJECTED' })
    assert.ok(isHitl(r.body.approval))
    const log = (await w.get('/audit-log')).body
    assert.equal(log.chainValid, true)
    assert.deepEqual(log.entries.map((e: any) => e.kind).filter((k: string) => k !== 'AI_REASONING'), ['COMMAND_SENT', 'HITL_REQUESTED', 'HUMAN_DECISION', 'COMMAND_BLOCKED'])
  } finally { await w.close() }
})

test('PATCH /approvals/:id validates its input', async () => {
  const w = await makeWorld()
  try {
    await deploy(w)
    const id = (await w.post('/approvals', { command: cmd('ENTER_UNSTABLE_ZONE', { params: { target: [0, 0, 0] } }), reasoning: 'x' })).body.approvalId
    assert.equal((await w.patch('/approvals/apr-9999', { decision: 'APPROVED', decidedBy: 'op' })).status, 404)
    assert.equal((await w.patch(`/approvals/${id}`, { decision: 'MAYBE', decidedBy: 'op' })).status, 400)
    assert.equal((await w.patch(`/approvals/${id}`, { decision: 'APPROVED' })).status, 400)
    assert.equal((await w.patch(`/approvals/${id}`, { decision: 'APPROVED', decidedBy: '  ' })).status, 400)
    assert.equal((await w.get('/approvals?status=pending')).body.approvals.length, 1, 'bad requests leave it pending')
  } finally { await w.close() }
})

test('an expired approval cannot be approved late', async () => {
  const w = await makeWorld({ ttlMs: 5_000 })
  try {
    await deploy(w)
    const id = (await w.post('/approvals', { command: cmd('ENTER_UNSTABLE_ZONE', { params: { target: [0, 0, 0] } }), reasoning: 'x' })).body.approvalId
    w.advance(6_000)
    const r = await w.patch(`/approvals/${id}`, { decision: 'APPROVED', decidedBy: 'op' })
    assert.equal(r.body.approval.decision, 'EXPIRED')
    assert.equal(r.body.dispatch.status, 'BLOCKED')
  } finally { await w.close() }
})

test('POST /approvals rejects commands that do not need approval, and malformed commands', async () => {
  const w = await makeWorld()
  try {
    assert.equal((await w.post('/approvals', { command: cmd('MOVE', { params: { velocity: 0.5 } }), reasoning: 'x' })).status, 400)
    assert.equal((await w.post('/approvals', { command: { type: 'CLEAR_DEBRIS' }, reasoning: 'x' })).status, 400)
    assert.equal((await w.post('/approvals', {})).status, 400)
  } finally { await w.close() }
})

test('first aid is proximity gated: refused beyond 1.5 m, allowed beside the survivor, then approved and delivered', async () => {
  const w = await makeWorld()
  try {
    await deploy(w)
    const command = cmd('DELIVER_FIRST_AID', { params: { target: [6, 0, -4], pod: 'MEDICAL_POD' } })
    const far = await w.post('/approvals', { command, reasoning: 'Survivor 1 triaged URGENT' })
    assert.equal(far.status, 422)
    assert.equal(far.body.error, 'OUT_OF_RANGE')
    assert.ok(far.body.distanceM > 1.5)
    await w.driveTo([6, 0, -4])
    const near = await w.post('/approvals', { command, reasoning: 'Survivor 1 triaged URGENT' })
    assert.equal(near.status, 201)
    const r = await w.patch(`/approvals/${near.body.approvalId}`, { decision: 'APPROVED', decidedBy: 'medic-1' })
    assert.equal(r.body.dispatch.ack.accepted, true)
  } finally { await w.close() }
})

test('POST /commands sends safe commands now and the controller still rejects velocity 5.0 m/s', async () => {
  const w = await makeWorld()
  try {
    await deploy(w)
    const bad = await w.post('/commands', { command: cmd('MOVE', { params: { velocity: 5 } }), reasoning: 'bounds test' })
    assert.equal(bad.status, 200)
    assert.deepEqual([bad.body.status, bad.body.ack.accepted, bad.body.ack.reason], ['SENT', false, 'VELOCITY_OUT_OF_BOUNDS'])
    const stop = await w.post('/commands', { command: cmd('ESTOP'), reasoning: 'operator E-STOP' })
    assert.equal(stop.body.ack.accepted, true)
    assert.equal(w.link.latestTelemetry()!.controller.state, 'ESTOP')
    // A consequential command is held, even with ESTOP latched. The controller would refuse it later.
    const held = await w.post('/commands', { command: cmd('ENTER_UNSTABLE_ZONE', { params: { target: [0, 0, 0] } }), reasoning: 'x' })
    assert.equal(held.status, 201)
    assert.equal(held.body.status, 'AWAITING_APPROVAL')
  } finally { await w.close() }
})

test('GET /ranking puts B2 first and B3 second, excludes cleared and blocked sectors, never exceeds 95', async () => {
  const w = await makeWorld()
  try {
    const r = (await w.get('/ranking')).body
    assert.deepEqual(r.ranked.slice(0, 2).map((z: any) => z.id), ['B2', 'B3'])
    assert.deepEqual(r.excluded.map((z: any) => z.id).sort(), ['A2', 'B1'])
    for (const z of r.ranked) assert.ok(z.survivorConfidence <= 95 && z.hazardConfidence <= 95)
    const plan = (await w.get('/plan')).body.plan
    assert.equal(plan.zoneId, 'B2')
    assert.ok(plan.steps.length >= 1)
    assert.match(plan.rationale, /SIMULATED/)
  } finally { await w.close() }
})

test('POST /faults/comms-loss pauses heartbeats so the controller enters SAFE_STOP', async () => {
  const w = await makeWorld()
  try {
    await deploy(w)
    assert.equal((await w.post('/faults/comms-loss', { durationMs: 99999999 })).status, 400)
    assert.equal((await w.post('/faults/comms-loss', { durationMs: 10_000 })).status, 200)
    w.advance(3_000)
    assert.equal(w.link.latestTelemetry()!.controller.state, 'SAFE_STOP')
    assert.equal(w.link.latestTelemetry()!.fault, 'COMMS_LOSS')
  } finally { await w.close() }
})

test('unknown routes return 404 and the audit log endpoint verifies the chain', async () => {
  const w = await makeWorld()
  try {
    assert.equal((await w.get('/nope')).status, 404)
    const log = (await w.get('/audit-log')).body
    assert.equal(log.chainValid, true)
    assert.equal(typeof log.count, 'number')
  } finally { await w.close() }
})

test('POST /hazards AFTERSHOCK lifts the sector hazard to >= 60% so the plan advises SPHERICAL, then expires', async () => {
  const w = await makeWorld()
  try {
    assert.equal((await w.get('/plan')).body.plan.suggestedMode, 'CRAWLING')
    assert.equal((await w.post('/hazards', { hazardId: 'H-03', type: 'AFTERSHOCK', sectorId: 'ZZ' })).status, 400)
    assert.equal((await w.post('/hazards', { type: 'AFTERSHOCK', sectorId: 'B2' })).status, 400)
    const r = await w.post('/hazards', { hazardId: 'H-03', type: 'AFTERSHOCK', sectorId: 'B2', durationMs: 20_000 })
    assert.equal(r.status, 201)
    assert.equal(r.body.plan.suggestedMode, 'SPHERICAL')
    assert.ok(r.body.plan.steps.some((s: any) => s.command.type === 'ENTER_UNSTABLE_ZONE'))
    const b2 = (await w.get('/ranking')).body.ranked.find((z: any) => z.id === 'B2')
    assert.ok(b2.hazardConfidence >= 60 && b2.hazardConfidence <= 95)
    w.advance(21_000)
    assert.equal((await w.get('/plan')).body.plan.suggestedMode, 'CRAWLING')
  } finally { await w.close() }
})
