import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WebSocketServer, type WebSocket } from 'ws'
import { WsQnxClient } from '../src/qnxClient.ts'
import { DemoRuntime } from '../../simulator/src/core/demoRuntime.ts'
import { startControllerBridge } from '../../simulator/src/controllerBridge.ts'
import { cmd } from './helpers.ts'
import type { HitlApproval } from '../../schemas/ts/index.ts'

/** A fake QNX endpoint that records every frame it receives on /control. */
async function fakeQnx(): Promise<{ port: number; frames: any[]; sockets: Set<WebSocket>; close(): Promise<void> }> {
  const frames: any[] = []
  const sockets = new Set<WebSocket>()
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise(r => wss.once('listening', r))
  wss.on('connection', (ws, req) => {
    if (req.url !== '/control') return // /telemetry stays silent
    sockets.add(ws)
    ws.on('message', raw => {
      const m = JSON.parse(raw.toString())
      frames.push(m)
      if (m.type && m.type !== 'HEARTBEAT' && m.commandId) ws.send(JSON.stringify({ commandId: m.commandId, accepted: m.type !== 'MOVE', ...(m.type === 'MOVE' ? { reason: 'VELOCITY_OUT_OF_BOUNDS' } : {}) }))
    })
  })
  return { port: (wss.address() as { port: number }).port, frames, sockets, close: () => new Promise<void>(r => { for (const c of wss.clients) c.terminate(); wss.close(() => r()) }) }
}
const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))
async function until(cond: () => boolean, ms = 4000): Promise<void> {
  for (const t0 = Date.now(); !cond(); await sleep(20)) if (Date.now() - t0 > ms) throw new Error('timed out waiting for condition')
}

test('WsQnxClient sends {"type":"HEARTBEAT","timestampMs":n} on /control at the configured period', async () => {
  const q = await fakeQnx()
  const c = new WsQnxClient({ baseUrl: `ws://127.0.0.1:${q.port}`, heartbeatMs: 40 })
  try {
    c.start()
    await until(() => c.connected())
    await sleep(500)
    const beats = q.frames.filter(f => f.type === 'HEARTBEAT')
    assert.ok(beats.length >= 4, `expected >= 4 heartbeats, got ${beats.length}`)
    for (const b of beats) {
      assert.deepEqual(Object.keys(b).sort(), ['timestampMs', 'type'])
      assert.ok(Number.isInteger(b.timestampMs) && b.timestampMs >= 0)
    }
    assert.ok(beats[beats.length - 1].timestampMs > beats[0].timestampMs, 'timestamps advance')
    assert.ok(c.heartbeatsSent() >= beats.length)
  } finally { await c.stop(); await q.close() }
})

test('default heartbeat period is 500 ms', async () => {
  const q = await fakeQnx()
  const c = new WsQnxClient({ baseUrl: `ws://127.0.0.1:${q.port}` })
  try {
    c.start()
    await until(() => q.frames.filter(f => f.type === 'HEARTBEAT').length >= 3)
    const ts = q.frames.filter(f => f.type === 'HEARTBEAT').map(f => f.timestampMs)
    for (let i = 1; i < ts.length; i++) assert.ok(ts[i] - ts[i - 1] >= 400 && ts[i] - ts[i - 1] <= 800, `gap ${ts[i] - ts[i - 1]} ms`)
  } finally { await c.stop(); await q.close() }
})

test('pauseHeartbeat stops heartbeats (H-04 fault injection) and they resume afterwards', async () => {
  const q = await fakeQnx()
  const c = new WsQnxClient({ baseUrl: `ws://127.0.0.1:${q.port}`, heartbeatMs: 30 })
  try {
    c.start()
    await until(() => q.frames.some(f => f.type === 'HEARTBEAT'))
    c.pauseHeartbeat(300)
    await sleep(60)
    const before = q.frames.filter(f => f.type === 'HEARTBEAT').length
    await sleep(150)
    assert.equal(q.frames.filter(f => f.type === 'HEARTBEAT').length, before, 'none while paused')
    await sleep(300)
    assert.ok(q.frames.filter(f => f.type === 'HEARTBEAT').length > before, 'resumed')
  } finally { await c.stop(); await q.close() }
})

test('WsQnxClient forwards MissionCommand and HitlApproval frames and returns the controller ack', async () => {
  const q = await fakeQnx()
  const c = new WsQnxClient({ baseUrl: `ws://127.0.0.1:${q.port}`, heartbeatMs: 1000 })
  try {
    c.start()
    await until(() => c.connected())
    const ok = await c.send(cmd('STOP'))
    assert.deepEqual(ok, { accepted: true })
    const rej = await c.send(cmd('MOVE', { params: { velocity: 5 } }))
    assert.deepEqual(rej, { accepted: false, reason: 'VELOCITY_OUT_OF_BOUNDS' })
    const approval: HitlApproval = { schemaVersion: '1.0', simulated: true, timestampMs: 1, approvalId: 'apr-1', commandId: 'x', kind: 'DEBRIS_CLEARANCE', decision: 'APPROVED', reasoning: 'r', decidedBy: 'op', decidedAtMs: 1 }
    c.notifyApproval(approval)
    await sleep(50)
    assert.ok(q.frames.some(f => f.type === 'STOP'))
    assert.ok(q.frames.some(f => f.approvalId === 'apr-1' && f.decision === 'APPROVED'))
  } finally { await c.stop(); await q.close() }
})

test('WsQnxClient reports QNX_UNAVAILABLE when the controller is down and times out silent acks', async () => {
  const down = new WsQnxClient({ baseUrl: 'ws://127.0.0.1:1', reconnectMs: 5000 })
  down.start()
  assert.deepEqual(await down.send(cmd('STOP')), { accepted: false, reason: 'QNX_UNAVAILABLE' })
  await down.stop()

  const silent = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise(r => silent.once('listening', r))
  const c = new WsQnxClient({ baseUrl: `ws://127.0.0.1:${(silent.address() as { port: number }).port}`, ackTimeoutMs: 100, heartbeatMs: 1000 })
  try {
    c.start()
    await until(() => c.connected())
    assert.deepEqual(await c.send(cmd('STOP')), { accepted: false, reason: 'ACK_TIMEOUT' })
  } finally { await c.stop(); for (const s of silent.clients) s.terminate(); await new Promise<void>(r => silent.close(() => r())) }
})

test('WsQnxClient against the controller bridge: heartbeats keep the watchdog alive and telemetry arrives', async () => {
  const start = Date.now()
  const runtime = new DemoRuntime({ autoHeartbeat: false, scriptedFaults: false })
  const bridge = await startControllerBridge({ port: 0, runtime, clock: () => Date.now() - start })
  const c = new WsQnxClient({ baseUrl: `ws://127.0.0.1:${bridge.port}`, heartbeatMs: 100 })
  try {
    c.start()
    await until(() => c.latestTelemetry()?.controller.watchdogOk === true)
    const t = c.latestTelemetry()
    assert.ok(t, 'telemetry received')
    assert.equal(t!.controller.watchdogOk, true)
    assert.deepEqual(await c.send(cmd('DEPLOY')), { accepted: true })
    await sleep(2_600) // longer than the 2 s watchdog: still RUNNING because heartbeats continue
    assert.equal(c.latestTelemetry()!.controller.state, 'RUNNING')
    c.pauseHeartbeat(10_000)
    await sleep(2_600)
    assert.equal(c.latestTelemetry()!.controller.state, 'SAFE_STOP')
  } finally { await c.stop(); await bridge.close() }
})
