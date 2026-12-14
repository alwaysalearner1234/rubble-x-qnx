// Test harness: agent service + in-process controller twin on a fake clock, plus mock Medical and Rescue Ops services.
import { createServer, type Server } from 'node:http'
import { DemoRuntime } from '../../simulator/src/core/demoRuntime.ts'
import { steer } from '../../simulator/src/core/navigator.ts'
import { LocalQnxClient } from '../src/qnxClient.ts'
import { startAgentServer, type AgentServer } from '../src/server.ts'
import type { MissionCommand } from '../../schemas/ts/index.ts'

export interface Mock { url: string; received: Array<{ path: string; body: any }>; close(): Promise<void> }

export async function mockService(status = 201): Promise<Mock> {
  const received: Mock['received'] = []
  const srv: Server = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    received.push({ path: req.url ?? '', body: raw ? JSON.parse(raw) : {} })
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
  })
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  return { url: `http://127.0.0.1:${port}`, received, close: () => new Promise<void>(r => srv.close(() => r())) }
}

let seq = 0
export const cmd = (type: MissionCommand['type'], extra: Partial<MissionCommand> = {}): MissionCommand => ({
  schemaVersion: '1.0', simulated: true, timestampMs: 0, commandId: `t-${++seq}`, robotId: 'rx-01', type, origin: 'OPERATOR', ...extra,
})

export interface World {
  clock: { t: number }
  runtime: DemoRuntime
  link: LocalQnxClient
  server: AgentServer
  medical: Mock
  ops: Mock
  base: string
  get(path: string): Promise<{ status: number; body: any }>
  post(path: string, body: unknown): Promise<{ status: number; body: any }>
  patch(path: string, body: unknown): Promise<{ status: number; body: any }>
  /** Advance the fake clock, sending heartbeats unless the link is paused. */
  advance(ms: number): void
  /** Steer the robot to a point with TURN/MOVE commands through the agent's QNX link. */
  driveTo(target: readonly number[], maxMs?: number): Promise<void>
  close(): Promise<void>
}

export async function makeWorld(opts: { medicalStatus?: number; opsStatus?: number; ttlMs?: number } = {}): Promise<World> {
  const clock = { t: 0 }
  const runtime = new DemoRuntime({ autoHeartbeat: false, scriptedFaults: false, noise: 0 })
  const link = new LocalQnxClient({ runtime, clock: () => clock.t })
  const medical = await mockService(opts.medicalStatus)
  const ops = await mockService(opts.opsStatus)
  const server = await startAgentServer({
    port: 0, qnx: link, now: () => clock.t, startLink: false, approvalTtlMs: opts.ttlMs,
    medicalUrl: medical.url, opsUrl: ops.url,
  })
  const base = `http://127.0.0.1:${server.port}`
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
  const advance = (ms: number): void => {
    for (let left = ms; left > 0; left -= 100) {
      clock.t += Math.min(100, left)
      link.beat()
      link.step()
    }
  }
  const world: World = {
    clock, runtime, link, server, medical, ops, base,
    get: p => call('GET', p), post: (p, b) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b),
    advance,
    async driveTo(target, maxMs = 120_000) {
      for (let spent = 0; spent < maxMs; spent += 100) {
        advance(100)
        const s = steer(link.latestTelemetry()!.pose, target, { speed: 0.8 })
        if (s.arrived) { await link.send(cmd('STOP')); return }
        await link.send(cmd('TURN', { params: { turnRate: s.turnRate } }))
        await link.send(cmd('MOVE', { params: { velocity: s.velocity } }))
      }
      throw new Error(`did not reach ${target}`)
    },
    async close() { await server.close(); await medical.close(); await ops.close() },
  }
  advance(600) // first heartbeat and telemetry
  return world
}

export const deploy = async (w: World): Promise<void> => {
  const r = await w.post('/commands', { command: cmd('DEPLOY'), reasoning: 'start mission' })
  if (!r.body?.ack?.accepted) throw new Error(`deploy failed ${JSON.stringify(r.body)}`)
}
