// One-command local demo: simulator (with the controller twin on 9000 unless --qnx), agent 9200, rescue ops 9400, dashboard 5173.
// Medical (9300) is Kinster's Python service. Start it separately; the dashboard shows MED DEMO until it answers.
//   npm run start:all            # no QEMU: TypeScript controller twin on ws://localhost:9000
//   npm run start:all -- --qnx   # QNX controller already running in QEMU on ws://localhost:9000
// All values are SIMULATED.
import { spawn } from 'node:child_process'

const useQnx = process.argv.includes('--qnx')
const procs = [
  ['sim', 'node', ['simulator/src/server.ts', ...(useQnx ? [] : ['--standalone'])]],
  ['agent', 'node', ['ai-agent/src/server.ts']],
  ['ops', 'node', ['rescue-ops/src/server.ts']],
  ['dash', process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--prefix', 'dashboard', 'run', 'dev']],
]

const children = procs.map(([name, cmd, args]) => {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' && cmd.endsWith('.cmd') })
  const out = (buf) => { for (const line of buf.toString().split(/\r?\n/)) if (line.trim()) console.log(`[${name}] ${line}`) }
  child.stdout.on('data', out)
  child.stderr.on('data', out)
  child.on('exit', code => console.log(`[${name}] exited (${code})`))
  return child
})

console.log(`RUBBLE-X QNX (SIMULATED): ${useQnx ? 'using the QNX controller on :9000' : 'controller twin on :9000'}, sim :9100, agent :9200, ops :9400, dashboard http://localhost:5173`)
const stop = () => { for (const c of children) c.kill(); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
