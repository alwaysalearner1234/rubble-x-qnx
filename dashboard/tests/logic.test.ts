import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gate, buildActionCommand, type GateContext } from '../src/lib/gates.ts'
import { DemoAgent } from '../src/lib/demoAgent.ts'
import { MEDICAL_LABEL, MedicalDemo, suggestTriage } from '../src/lib/medicalDemo.ts'
import type { SurvivorIncident, Telemetry } from '../src/lib/types.ts'

const tel = (x: number, z: number, over: Partial<Telemetry['controller']> = {}, mode: Telemetry['operatingMode'] = 'CRAWLING'): Telemetry => ({
  schemaVersion: '1.0', simulated: true, timestampMs: 1000, robotId: 'rx-01', pose: { x, y: 0, z, heading: 0 },
  operatingMode: mode, transformationProgress: 0, velocity: 0, battery: 99, linkQuality: 96, fault: 'NONE',
  controller: { state: 'RUNNING', estopLatched: false, watchdogOk: true, lastHeartbeatMs: 900, ...over },
})
const s1: SurvivorIncident = {
  schemaVersion: '1.0', simulated: true, timestampMs: 1, incidentId: 'inc-survivor-1', status: 'SIGNAL_MARKED',
  position: [6, 0, -4], sectorId: 'B2', confidence: 83, evidence: ['THERMAL', 'ACOUSTIC', 'CO2'],
}
const ctx = (over: Partial<GateContext> = {}): GateContext => ({ incidents: [s1], cleared: [], zoneEntered: false, aidDelivered: [], ...over })

test('first aid is enabled only within 1.5 m of a marked survivor', () => {
  assert.equal(gate('DELIVER_FIRST_AID', tel(6, -2.4), ctx()).enabled, false) // 1.6 m
  assert.equal(gate('DELIVER_FIRST_AID', tel(6, -2.6), ctx()).enabled, true) // 1.4 m
  assert.equal(gate('DELIVER_FIRST_AID', tel(6, -4), ctx({ incidents: [] })).enabled, false)
  assert.equal(gate('DELIVER_FIRST_AID', tel(6, -4), ctx({ aidDelivered: ['inc-survivor-1'] })).enabled, false)
})

test('consequential actions are disabled while the controller is not RUNNING', () => {
  for (const state of ['IDLE', 'SAFE_STOP', 'ESTOP'] as const) {
    const g = gate('DELIVER_FIRST_AID', tel(6, -4, { state }), ctx())
    assert.equal(g.enabled, false)
    assert.match(g.reason, new RegExp(state))
  }
})

test('debris clearance is gated on D-02 distance, hexapod mode and not already cleared', () => {
  assert.equal(gate('CLEAR_DEBRIS', tel(10, 4), ctx()).enabled, false)
  assert.equal(gate('CLEAR_DEBRIS', tel(14.6, 4), ctx()).enabled, true)
  assert.equal(gate('CLEAR_DEBRIS', tel(14.6, 4, {}, 'SPHERICAL'), ctx()).enabled, false)
  assert.equal(gate('CLEAR_DEBRIS', tel(14.6, 4), ctx({ cleared: ['D-02'] })).enabled, false)
})

test('action commands carry target, pod and no approvalId', () => {
  const g = gate('CLEAR_DEBRIS', tel(14.6, 4), ctx())
  const c = buildActionCommand('CLEAR_DEBRIS', g.target!, 1234.6, 'cmd-1')
  assert.deepEqual([c.type, c.params?.targetId, c.params?.pod, c.timestampMs, c.approvalId], ['CLEAR_DEBRIS', 'D-02', 'DEBRIS_GRIPPER_POD', 1235, undefined])
})

test('demo agent ranks B2 then B3 before deployment, confidence never above 95', () => {
  const a = new DemoAgent()
  a.note(tel(0, 0, { state: 'IDLE' }), null)
  const r = a.ranking(tel(0, 0, { state: 'IDLE' }))
  assert.deepEqual(r.ranked.slice(0, 2).map(z => z.id), ['B2', 'B3'])
  for (const z of r.ranked) assert.ok(z.survivorConfidence <= 95)
})

test('demo agent holds approvals as PENDING, decisions are final and need a name', () => {
  const a = new DemoAgent()
  const cmd = buildActionCommand('ENTER_UNSTABLE_ZONE', { id: 'B2-VOID', label: 'x', position: [4, 0, -4] }, 0, 'c-1')
  const p = a.request(cmd, 'aftershock', 0)
  assert.equal(p.decision, 'PENDING')
  assert.throws(() => a.decide(p.approvalId, 'APPROVED', ' ', 10))
  assert.equal(a.decide(p.approvalId, 'APPROVED', 'op', 10).approval.decision, 'APPROVED')
  assert.throws(() => a.decide(p.approvalId, 'REJECTED', 'op', 20))
  assert.throws(() => a.request({ ...cmd, type: 'MOVE' }, 'x', 0))
})

test('medical demo labels every alert and only a clinician sets clinicianApproved', () => {
  const m = new MedicalDemo(() => 5)
  const alert = m.ingest(s1)
  assert.equal(alert.label, MEDICAL_LABEL)
  assert.equal(alert.triage, 'URGENT_YELLOW') // HR 112, RR 24, leg entrapment
  assert.equal(alert.clinicianApproved, false)
  assert.equal(m.approve(alert.alertId, 'URGENT_YELLOW', 'Dr').clinicianApproved, true)
  assert.equal(suggestTriage({ respirationRateBpm: 35, conscious: true }), 'CRITICAL_RED')
  assert.equal(suggestTriage({}), 'UNASSESSED')
})

test('demo agent advises SPHERICAL in B2 during an aftershock and stops after it ends', () => {
  const a = new DemoAgent()
  const t = tel(0, 0, { state: 'IDLE' })
  assert.equal(a.plan(t, 1000)!.suggestedMode, 'CRAWLING')
  a.reportAftershock('B2', 20_000)
  const p = a.plan(t, 5_000)!
  assert.equal(p.zoneId, 'B2')
  assert.equal(p.suggestedMode, 'SPHERICAL')
  assert.equal(a.plan(t, 25_000)!.suggestedMode, 'CRAWLING')
})
