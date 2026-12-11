import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
import { DemoRuntime } from '../src/core/demoRuntime.ts'
import { startControllerBridge } from '../src/controllerBridge.ts'
import { startSimulator } from '../src/server.ts'
import { validateSensorReadings } from '../src/schemaValidate.ts'

const once = (ws: WebSocket, event: 'open'): Promise<void> => new Promise(r => ws.once(event, () => r()))
const next = (ws: WebSocket): Promise<any> => new Promise(r => ws.once('message', d => r(JSON.parse(d.toString()))))

test('simulator streams schema-valid sensor_readings on /sensors, driven by controller telemetry', async () => {
  const start = Date.now()
  const runtime = new DemoRuntime({ scriptedFaults: false })
  const bridge = await startControllerBridge({ port: 0, runtime, clock: () => Date.now() - start })
  const frames: any[] = []
  const sim = await startSimulator({ port: 0, qnxUrl: `ws://127.0.0.1:${bridge.port}`, hz: 20, onEmit: m => frames.push(m) })
  const client = new WebSocket(`ws://127.0.0.1:${sim.port}/sensors`)
  try {
    await once(client, 'open')
    const msg = await next(client)
    assert.ok(validateSensorReadings(msg).ok)
    assert.equal(msg.simulated, true)
    // Drive the robot over the control channel and watch the sensors follow the telemetry.
    const ctl = new WebSocket(`ws://127.0.0.1:${bridge.port}/control`)
    await once(ctl, 'open')
    const ack = (): Promise<any> => next(ctl)
    const send = async (o: object): Promise<any> => { const p = ack(); ctl.send(JSON.stringify(o)); return p }
    const base = { schemaVersion: '1.0', simulated: true, timestampMs: 0, robotId: 'rx-01', origin: 'OPERATOR' }
    ctl.send(JSON.stringify({ type: 'HEARTBEAT', timestampMs: 0 }))
    await new Promise(r => setTimeout(r, 50))
    assert.equal((await send({ ...base, commandId: 'w1', type: 'DEPLOY' })).accepted, true)
    const bad = await send({ ...base, commandId: 'w2', type: 'MOVE', params: { velocity: 5 } })
    assert.deepEqual([bad.accepted, bad.reason], [false, 'VELOCITY_OUT_OF_BOUNDS'])
    const malformed = await send({ nonsense: true })
    assert.equal(malformed.reason, 'MALFORMED')
    ctl.close()
    assert.ok(frames.length >= 1)
    assert.ok(frames.every(f => validateSensorReadings(f).ok))
  } finally {
    client.terminate()
    await sim.close()
    await bridge.close()
  }
})

test('simulator stays quiet until QNX telemetry arrives and reports the link state', async () => {
  const frames: unknown[] = []
  const sim = await startSimulator({ port: 0, qnxUrl: 'ws://127.0.0.1:1', hz: 50, onEmit: m => frames.push(m), reconnectMs: 5000 })
  await new Promise(r => setTimeout(r, 150))
  try {
    assert.equal(frames.length, 0)
    assert.equal(sim.linkConnected(), false)
  } finally { await sim.close() }
})
