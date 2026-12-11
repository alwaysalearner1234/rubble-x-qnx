// End-to-end run of the canonical demo scenario (docs/demo-scenario.md) across:
//   controller twin (simulator/src/core/localController.ts, mirrors qnx-controller/), sensor engine, AI agent service on HTTP,
//   Rescue Ops (real RescueOpsStore behind HTTP) and a mock Medical service.
// Mission time is a fake clock, so the scripted H-03 (t = 90 s) and H-04 (t = 120 s) hazards fire deterministically.
// The real QNX 8.0 controller in QEMU is not exercised here. See docs/evidence/README.md.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import Ajv2020 from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { DemoRuntime } from '../simulator/src/core/demoRuntime.ts'
import { steer } from '../simulator/src/core/navigator.ts'
import { LocalQnxClient } from '../ai-agent/src/qnxClient.ts'
import { startAgentServer } from '../ai-agent/src/server.ts'
import { fuse } from '../ai-agent/src/confidence.ts'
import { RescueOpsStore } from '../rescue-ops/src/missionStore.ts'
import type { MedicalAlert, MissionCommand, SensorReadings, SurvivorIncident } from '../schemas/ts/index.ts'

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false })
const schema = (n: string) => ajv.compile(JSON.parse(readFileSync(new URL(`../schemas/${n}.schema.json`, import.meta.url), 'utf8')))
const valid = {
  sensors: schema('sensor_readings'), telemetry: schema('telemetry'), incident: schema('survivor_incident'),
  alert: schema('medical_alert'), hitl: schema('hitl_approval'), command: schema('mission_command'),
}

async function listen(handler: Parameters<typeof createServer>[1]): Promise<{ url: string; close(): Promise<void> }> {
  const srv: Server = createServer(handler)
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, close: () => new Promise<void>(r => srv.close(() => r())) }
}
async function readBody(req: import('node:http').IncomingMessage): Promise<any> {
  let raw = ''
  for await (const c of req) raw += c
  return raw ? JSON.parse(raw) : {}
}

test('canonical demo scenario: Collapsed Apartment Block', async t => {
  // ---- services -----------------------------------------------------------------------------------------------
  const clock = { t: 0 }
  const runtime = new DemoRuntime({ autoHeartbeat: false, scriptedFaults: true, noise: 0 })
  const link = new LocalQnxClient({ runtime, clock: () => clock.t })

  const ops = new RescueOpsStore(() => clock.t)
  const opsSrv = await listen(async (req, res) => {
    const send = (s: number, b: unknown): void => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)) }
    try {
      const url = req.url ?? ''
      if (req.method === 'POST' && url === '/incidents') return send(201, ops.receiveIncident(await readBody(req)))
      if (req.method === 'PATCH' && url.startsWith('/incidents/')) return send(200, ops.updateIncidentStatus(decodeURIComponent(url.slice(11)), (await readBody(req)).status))
      if (req.method === 'POST' && url === '/alerts') return send(201, ops.receiveMedicalAlert(await readBody(req)))
      send(404, {})
    } catch (e) { send(400, { error: String(e) }) }
  })
  // Mock of the Stage 4 Medical contract (port 9300): POST /incidents, GET /alerts, PATCH /alerts/{id}.
  // Incoming incidents get an advisory, unapproved alert. Only a clinician PATCH sets clinicianApproved, and the
  // approved alert is then forwarded to Rescue Ops POST /alerts. Kinster's Python service replaces this.
  const medicalInbox: SurvivorIncident[] = []
  const medAlerts = new Map<string, MedicalAlert>()
  const VITALS: Record<string, MedicalAlert['vitals']> = {
    'inc-survivor-1': { heartRateBpm: 112, respirationRateBpm: 24, conscious: true, traumaFlags: ['LEG_ENTRAPMENT'] },
    'inc-survivor-2': { heartRateBpm: 96, respirationRateBpm: 18, conscious: true },
  }
  const medSrv = await listen(async (req, res) => {
    const send = (s: number, b: unknown): void => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)) }
    const url = req.url ?? ''
    if (req.method === 'POST' && url === '/incidents') {
      const inc = await readBody(req) as SurvivorIncident
      medicalInbox.push(inc)
      const alert: MedicalAlert = {
        schemaVersion: '1.0', simulated: true, timestampMs: clock.t, alertId: `med-${inc.incidentId}`, incidentId: inc.incidentId,
        triage: 'UNASSESSED', clinicianApproved: false, escalate: true, label: 'SIMULATED — Not a Medical Diagnosis',
        ...(VITALS[inc.incidentId] ? { vitals: VITALS[inc.incidentId] } : {}),
      }
      medAlerts.set(alert.alertId, alert)
      return send(201, alert)
    }
    if (req.method === 'GET' && url === '/alerts') return send(200, [...medAlerts.values()])
    if (req.method === 'PATCH' && url.startsWith('/alerts/')) {
      const cur = medAlerts.get(decodeURIComponent(url.slice(8)))
      const b = await readBody(req)
      if (!cur) return send(404, { error: 'unknown alert' })
      if (typeof b.reviewedBy !== 'string' || !b.reviewedBy.trim()) return send(400, { error: 'reviewedBy (clinician) is required' })
      const next: MedicalAlert = { ...cur, triage: b.triage, clinicianApproved: true, escalate: b.triage === 'CRITICAL_RED', timestampMs: clock.t }
      if (!valid.alert(next)) return send(400, { error: 'invalid medical_alert', errors: valid.alert.errors })
      medAlerts.set(next.alertId, next)
      await fetch(`${opsSrv.url}/alerts`, { method: 'POST', body: JSON.stringify(next) })
      return send(200, next)
    }
    send(404, {})
  })
  const agent = await startAgentServer({ port: 0, qnx: link, now: () => clock.t, startLink: false, medicalUrl: medSrv.url, opsUrl: opsSrv.url, approvalTtlMs: 60_000 })
  const base = `http://127.0.0.1:${agent.port}`
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: r.status, body: await r.json() }
  }

  // ---- helpers ------------------------------------------------------------------------------------------------
  let seq = 0
  const cmd = (type: MissionCommand['type'], params?: MissionCommand['params']): MissionCommand => ({
    schemaVersion: '1.0', simulated: true, timestampMs: clock.t, commandId: `e2e-${++seq}`, robotId: 'rx-01', type, origin: 'OPERATOR', ...(params ? { params } : {}),
  })
  const tel = () => link.latestTelemetry()!
  const sensors = (): SensorReadings => runtime.sensors(clock.t)!
  const advance = (ms: number): void => {
    for (let left = ms; left > 0; left -= 100) { clock.t += Math.min(100, left); link.beat(); link.step() }
  }
  const advanceTo = (tMs: number): void => advance(Math.max(0, tMs - clock.t))
  const send = async (c: MissionCommand, reasoning = 'e2e') => (await call('POST', '/commands', { command: c, reasoning })).body
  const driveTo = async (target: number[], speed = 0.8): Promise<number[]> => {
    const confidences: number[] = []
    for (let i = 0; i < 2000; i++) {
      advance(100)
      if (i % 10 === 0) {
        const s = sensors()
        assert.ok(valid.sensors(s), 'sensor_readings stay schema-valid')
        // The simulator feed into the agent: snapshot ingestion through POST /incidents.
        const r = await call('POST', '/incidents', { sensors: s })
        assert.equal(r.status, 201)
        confidences.push(r.body.fusion.survivorConfidence)
      }
      const st = steer(tel().pose, target, { speed, arriveM: 0.25 })
      if (st.arrived) { await link.send(cmd('STOP')); return confidences }
      await link.send(cmd('TURN', { turnRate: st.turnRate }))
      const ack = await link.send(cmd('MOVE', { velocity: st.velocity }))
      assert.equal(ack.accepted, true, `MOVE rejected: ${ack.reason}`)
    }
    throw new Error(`did not reach ${target}`)
  }
  const approveAction = async (c: MissionCommand, reasoning: string, decidedBy: string) => {
    const req = await call('POST', '/approvals', { command: c, reasoning })
    assert.equal(req.status, 201, JSON.stringify(req.body))
    assert.ok(valid.hitl(req.body))
    assert.equal(req.body.decision, 'PENDING')
    const done = await call('PATCH', `/approvals/${req.body.approvalId}`, { decision: 'APPROVED', decidedBy })
    assert.equal(done.status, 200)
    assert.ok(valid.hitl(done.body.approval))
    return done.body
  }
  const markSurvivor = async (incidentId: string, position: [number, number, number], sectorId: string): Promise<SurvivorIncident> => {
    const f = fuse(sensors().readings)
    assert.ok(f.evidence.length >= 2, `needs agreeing modalities, got ${f.evidence}`)
    const inc: SurvivorIncident = {
      schemaVersion: '1.0', simulated: true, timestampMs: clock.t, incidentId, status: 'SIGNAL_MARKED', position, sectorId,
      confidence: f.survivorConfidence, evidence: f.evidence,
    }
    assert.ok(valid.incident(inc))
    const r = await call('POST', '/incidents', inc)
    assert.equal(r.status, 201)
    assert.deepEqual(r.body.forwarded[incidentId], { medical: { ok: true, status: 201 }, rescueOps: { ok: true, status: 201 } })
    return inc
  }
  /** Clinician reviews through the Medical contract. Returns the approved alert. */
  const clinicianApprove = async (incidentId: string, triage: MedicalAlert['triage']): Promise<MedicalAlert> => {
    const alerts = await (await fetch(`${medSrv.url}/alerts`)).json() as MedicalAlert[]
    const a = alerts.find(x => x.incidentId === incidentId)!
    assert.ok(valid.alert(a))
    assert.equal(a.label, 'SIMULATED — Not a Medical Diagnosis')
    assert.equal(a.clinicianApproved, false, 'triage is advisory until a clinician approves')
    assert.equal((await fetch(`${medSrv.url}/alerts/${a.alertId}`, { method: 'PATCH', body: JSON.stringify({ triage }) })).status, 400, 'needs a named clinician')
    const r = await fetch(`${medSrv.url}/alerts/${a.alertId}`, { method: 'PATCH', body: JSON.stringify({ triage, reviewedBy: 'Dr. Sim' }) })
    assert.equal(r.status, 200)
    const approved = await r.json() as MedicalAlert
    assert.ok(valid.alert(approved))
    assert.equal(approved.clinicianApproved, true)
    return approved
  }

  try {
    advance(600)

    await t.test('1-2. deploy from [0,0,0]; agent ranks B2 first, B3 second', async () => {
      assert.ok(valid.telemetry(tel()))
      assert.equal((await send(cmd('DEPLOY'))).ack.accepted, true)
      assert.equal(tel().controller.state, 'RUNNING')
      const r = (await call('GET', '/ranking')).body
      assert.deepEqual(r.ranked.slice(0, 2).map((z: any) => z.id), ['B2', 'B3'])
      assert.equal((await call('GET', '/plan')).body.plan.zoneId, 'B2')
    })

    let s1!: SurvivorIncident
    await t.test('3-4. CRAWLING sweep toward B2; confidence rises (max 95); Survivor 1 SIGNAL_MARKED and forwarded', async () => {
      assert.equal(tel().operatingMode, 'CRAWLING')
      const conf = await driveTo([6, 0, -4])
      assert.ok(conf[conf.length - 1] > conf[0], `confidence should rise: ${conf.join(',')}`)
      assert.ok(conf.every(c => c >= 0 && c <= 95))
      s1 = await markSurvivor('inc-survivor-1', [6, 0, -4], 'B2')
      assert.ok(s1.confidence >= 60 && s1.confidence <= 95, `confidence ${s1.confidence}`)
      assert.equal(medicalInbox.length, 1, 'medical incident record created')
      assert.equal(ops.getState().incidents[0].incidentId, 'inc-survivor-1')
    })

    await t.test('5. H-03 aftershock at t=90 s: instability +2 in B2; AI suggests SPHERICAL; HITL enforced for ENTER_UNSTABLE_ZONE', async () => {
      const before = sensors().readings.instability!.value
      advanceTo(91_000)
      const during = sensors().readings.instability!.value
      assert.equal(Math.round((during - before) * 10) / 10, 2)
      // Operator alert -> agent. The agent now advises SPHERICAL transit with a gated ENTER_UNSTABLE_ZONE step.
      assert.equal((await call('POST', '/hazards', { hazardId: 'H-03', type: 'AFTERSHOCK', sectorId: 'B2', durationMs: 20_000 })).status, 201)
      const plan = (await call('GET', '/plan')).body.plan
      assert.equal(plan.zoneId, 'B2')
      assert.equal(plan.suggestedMode, 'SPHERICAL')
      const b2 = (await call('GET', '/ranking')).body.ranked.find((z: any) => z.id === 'B2')
      assert.ok(b2.hazardConfidence >= 60 && b2.hazardConfidence <= 95)
      const enter = plan.steps.find((s: any) => s.command.type === 'ENTER_UNSTABLE_ZONE').command as MissionCommand
      // HITL is enforced twice: the agent holds the command, and the controller refuses it without an approval.
      const held = await call('POST', '/commands', { command: enter, reasoning: 'plan step' })
      assert.equal(held.body.status, 'AWAITING_APPROVAL')
      assert.equal((await link.send({ ...enter, commandId: 'e2e-enter-noapproval' })).reason, 'APPROVAL_MISSING')
      await call('PATCH', `/approvals/${held.body.approval.approvalId}`, { decision: 'REJECTED', decidedBy: 'operator-1', note: 'transform first' })
      // SPHERICAL transit: transformation takes 4 s, and the tighter 0.5 m/s limit applies.
      assert.equal((await send(cmd('SET_MODE', { mode: 'SPHERICAL' }))).ack.accepted, true)
      assert.equal(tel().operatingMode, 'TRANSFORMING')
      advance(4_200)
      assert.equal(tel().operatingMode, 'SPHERICAL')
      assert.equal((await send(cmd('MOVE', { velocity: 0.8 }))).ack.reason, 'VELOCITY_OUT_OF_BOUNDS')
      const out = await approveAction(cmd('ENTER_UNSTABLE_ZONE', { target: [4, 0, -4], targetId: 'B2-VOID' }), 'H-03 aftershock: B2 instability raised. SPHERICAL transit advised.', 'operator-1')
      assert.equal(out.dispatch.ack.accepted, true)
      assert.equal((await send(cmd('SET_MODE', { mode: 'CRAWLING' }))).ack.accepted, true)
      advance(4_200)
      assert.equal(tel().operatingMode, 'CRAWLING')
    })

    await t.test('6. H-04 comms loss at t=120 s: SAFE_STOP and STALE sensors; link restores; operator reset', async () => {
      advanceTo(123_000)
      assert.equal(tel().controller.state, 'SAFE_STOP')
      assert.equal(tel().fault, 'COMMS_LOSS')
      assert.equal(tel().velocity, 0)
      advanceTo(124_000)
      const stale = sensors()
      assert.ok(valid.sensors(stale))
      for (const r of Object.values(stale.readings)) assert.equal(r.status, 'STALE')
      assert.equal((await send(cmd('MOVE', { velocity: 0.3 }))).ack.reason, 'SAFE_STOP_ACTIVE')
      assert.equal((await send(cmd('ESTOP_RESET'))).ack.reason, 'HEARTBEAT_STALE', 'reset needs the link back')
      advanceTo(130_600)
      assert.equal((await send(cmd('ESTOP_RESET'))).ack.accepted, true)
      assert.equal(tel().controller.state, 'RUNNING')
      assert.notEqual(sensors().readings.thermal.status, 'STALE')
    })

    await t.test('7-8. clinician approves URGENT_YELLOW via the Medical contract; HITL enforced for DELIVER_FIRST_AID within 1.5 m', async () => {
      const a1 = await clinicianApprove('inc-survivor-1', 'URGENT_YELLOW')
      assert.equal(a1.vitals?.heartRateBpm, 112)
      assert.equal(ops.getState().extractionQueue[0].triage, 'URGENT_YELLOW')
      const aid = cmd('DELIVER_FIRST_AID', { target: [6, 0, -4], targetId: 'inc-survivor-1', pod: 'MEDICAL_POD' })
      // Without approval the controller refuses it.
      assert.equal((await link.send({ ...aid, commandId: 'e2e-noapproval' })).reason, 'APPROVAL_MISSING')
      const out = await approveAction(aid, 'Survivor 1 triaged URGENT_YELLOW by clinician.', 'medic-1')
      assert.equal(out.dispatch.ack.accepted, true)
    })

    await t.test('9. move to B3; D-02 hides Survivor 2 thermal; approved CLEAR_DEBRIS; Survivor 2 marked', async () => {
      await driveTo([15, 0, 4])
      const blocked = fuse(sensors().readings)
      assert.ok(sensors().readings.thermal.value < 25, `thermal occluded, got ${sensors().readings.thermal.value}`)
      assert.ok(!blocked.evidence.includes('THERMAL'))
      // Out of range from the staging lane would be refused. Here the robot is about 1 m from D-02.
      const out = await approveAction(cmd('CLEAR_DEBRIS', { target: [16, 0, 4], targetId: 'D-02', pod: 'DEBRIS_GRIPPER_POD' }), 'D-02 blocks Survivor 2. Loose debris only.', 'operator-1')
      assert.equal(out.dispatch.ack.accepted, true)
      advance(200)
      assert.ok(sensors().readings.thermal.value > 25, 'thermal appears once D-02 is cleared')
      await driveTo([17.5, 0, 4], 0.5)
      const s2 = await markSurvivor('inc-survivor-2', [18, 0, 4], 'B3')
      assert.ok(s2.confidence <= 95)
    })

    await t.test('10. extraction queue orders Survivor 1 then Survivor 2', async () => {
      await clinicianApprove('inc-survivor-2', 'DELAYED_GREEN')
      assert.deepEqual(ops.getState().extractionQueue.map(q => q.incidentId), ['inc-survivor-1', 'inc-survivor-2'])
    })

    await t.test('11. global E-STOP overrides everything; velocity 5.0 m/s is rejected', async () => {
      await send(cmd('MOVE', { velocity: 0.5 }))
      const e = await send(cmd('ESTOP'), 'operator E-STOP demo')
      assert.equal(e.ack.accepted, true)
      assert.deepEqual([tel().controller.state, tel().controller.estopLatched, tel().velocity], ['ESTOP', true, 0])
      assert.equal((await send(cmd('MOVE', { velocity: 0.2 }))).ack.reason, 'ESTOP_LATCHED')
      assert.equal((await send({ ...cmd('ESTOP_RESET'), origin: 'AI_AGENT' })).ack.reason, 'NOT_AUTHORIZED')
      assert.equal((await send(cmd('ESTOP_RESET'))).ack.accepted, true)
      const bad = cmd('MOVE', { velocity: 5.0 })
      assert.ok(valid.command(bad), 'the command is well-formed, only out of bounds')
      const r = await send(bad)
      assert.deepEqual([r.ack.accepted, r.ack.reason], [false, 'VELOCITY_OUT_OF_BOUNDS'])
      assert.equal(tel().controller.lastRejectReason, 'VELOCITY_OUT_OF_BOUNDS')
    })

    await t.test('audit log covers every human decision and its hash chain verifies', async () => {
      const log = (await call('GET', '/audit-log')).body
      assert.equal(log.chainValid, true)
      const decisions = log.entries.filter((e: any) => e.kind === 'HUMAN_DECISION').map((e: any) => e.payload.kind)
      assert.deepEqual(decisions, ['ENTER_UNSTABLE_ZONE', 'ENTER_UNSTABLE_ZONE', 'FIRST_AID_DELIVERY', 'DEBRIS_CLEARANCE'])
      assert.equal(log.entries.filter((e: any) => e.kind === 'COMMAND_BLOCKED').length, 1, 'the rejected plan step was never sent')
    })
  } finally {
    await agent.close()
    await opsSrv.close()
    await medSrv.close()
  }
})
