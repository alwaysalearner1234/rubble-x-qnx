import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LocalController } from '../src/core/localController.ts'
import { steer } from '../src/core/navigator.ts'
import { validateTelemetry } from '../src/schemaValidate.ts'
import type { HitlApproval, MissionCommand } from '../../schemas/ts/index.ts'

let n = 0
const cmd = (type: MissionCommand['type'], extra: Partial<MissionCommand> = {}): MissionCommand => ({
  schemaVersion: '1.0', simulated: true, timestampMs: 0, commandId: `c${++n}`, robotId: 'rx-01', type, origin: 'OPERATOR', ...extra,
})
function deployed(): { c: LocalController; now: number } {
  const c = new LocalController()
  c.heartbeat(0)
  assert.ok(c.handle(cmd('DEPLOY'), 0).accepted)
  return { c, now: 0 }
}

test('velocity 5.0 m/s is rejected, not clamped', () => {
  const { c, now } = deployed()
  const ack = c.handle(cmd('MOVE', { params: { velocity: 5 } }), now)
  assert.deepEqual([ack.accepted, ack.reason], [false, 'VELOCITY_OUT_OF_BOUNDS'])
  assert.equal(c.telemetry(now).velocity, 0)
  assert.equal(c.telemetry(now).controller.lastRejectReason, 'VELOCITY_OUT_OF_BOUNDS')
})

test('E-STOP latches, wins over motion commands and needs an operator reset', () => {
  const { c, now } = deployed()
  c.handle(cmd('MOVE', { params: { velocity: 0.8 } }), now)
  assert.ok(c.handle(cmd('ESTOP', { origin: 'AI_AGENT' }), now).accepted)
  const t = c.telemetry(now)
  assert.deepEqual([t.controller.state, t.controller.estopLatched, t.velocity], ['ESTOP', true, 0])
  assert.equal(c.handle(cmd('MOVE', { params: { velocity: 0.1 } }), now).reason, 'ESTOP_LATCHED')
  assert.equal(c.handle(cmd('ESTOP_RESET', { origin: 'AI_AGENT' }), now).reason, 'NOT_AUTHORIZED')
  assert.ok(c.handle(cmd('ESTOP_RESET'), now).accepted)
  assert.equal(c.telemetry(now).controller.state, 'RUNNING')
})

test('missing heartbeat for 2 s trips SAFE_STOP with COMMS_LOSS and an operator reset needs a fresh heartbeat', () => {
  const { c } = deployed()
  c.tick(0)
  c.tick(2100)
  const t = c.telemetry(2100)
  assert.deepEqual([t.controller.state, t.fault, t.controller.watchdogOk], ['SAFE_STOP', 'COMMS_LOSS', false])
  assert.equal(c.handle(cmd('ESTOP_RESET'), 2100).reason, 'HEARTBEAT_STALE')
  c.heartbeat(2200)
  assert.ok(c.handle(cmd('ESTOP_RESET'), 2200).accepted)
  assert.equal(c.telemetry(2200).controller.state, 'RUNNING')
})

test('consequential commands need an approval bound to that command, used once', () => {
  const { c, now } = deployed()
  const base = { params: { target: [6, 0, -4] as [number, number, number] } }
  assert.equal(c.handle(cmd('DELIVER_FIRST_AID', base), now).reason, 'APPROVAL_MISSING')
  const x = cmd('DELIVER_FIRST_AID', { ...base, approvalId: 'apr-1' })
  assert.equal(c.handle(x, now).reason, 'APPROVAL_NOT_GRANTED')
  const grant: HitlApproval = { schemaVersion: '1.0', simulated: true, timestampMs: 0, approvalId: 'apr-1', commandId: x.commandId, kind: 'FIRST_AID_DELIVERY', decision: 'APPROVED', reasoning: 'r', decidedBy: 'op', decidedAtMs: 0 }
  c.onApproval(grant)
  assert.ok(c.handle(x, now).accepted)
  assert.equal(c.handle(x, now).reason, 'APPROVAL_NOT_GRANTED', 'single use')
})

test('mode switch to SPHERICAL passes through TRANSFORMING and reports progress', () => {
  const { c } = deployed()
  c.tick(0)
  assert.ok(c.handle(cmd('SET_MODE', { params: { mode: 'SPHERICAL' } }), 0).accepted)
  assert.equal(c.telemetry(0).operatingMode, 'TRANSFORMING')
  assert.equal(c.handle(cmd('MOVE', { params: { velocity: 0.1 } }), 0).reason, 'MODE_NOT_ALLOWED')
  for (let t = 100; t <= 4200; t += 100) { c.heartbeat(t); c.tick(t) }
  const tel = c.telemetry(4200)
  assert.deepEqual([tel.operatingMode, tel.transformationProgress], ['SPHERICAL', 100])
  assert.equal(c.handle(cmd('MOVE', { params: { velocity: 0.8 } }), 4200).reason, 'VELOCITY_OUT_OF_BOUNDS')
})

test('steering drives the robot to survivor 1 and telemetry validates against the schema', () => {
  const { c } = deployed()
  const target = [6, 0, -4]
  let now = 0
  for (let i = 0; i < 400; i++) {
    now += 100
    c.heartbeat(now); c.tick(now)
    const s = steer(c.telemetry(now).pose, target)
    if (s.arrived) { c.handle(cmd('STOP'), now); break }
    c.handle(cmd('TURN', { params: { turnRate: s.turnRate } }), now)
    c.handle(cmd('MOVE', { params: { velocity: s.velocity } }), now)
  }
  const t = c.telemetry(now)
  assert.ok(Math.hypot(t.pose.x - 6, t.pose.z + 4) < 0.6, `robot at ${t.pose.x}, ${t.pose.z}`)
  const v = validateTelemetry(t)
  assert.ok(v.ok, v.ok ? '' : v.errors.join('; '))
})
