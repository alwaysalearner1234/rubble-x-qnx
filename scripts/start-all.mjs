// One-command local demo: simulator (with the controller twin on 9000 unless --qnx), agent 9200, medical 9300,
// rescue ops 9400, dashboard 5173.
//   npm run start:all                 # no QEMU: TypeScript controller twin on ws://localhost:9000
//   npm run start:all -- --qnx        # QNX controller already running in QEMU on ws://localhost:9000
//   npm run start:all -- --no-medical # do not start the Python medical service
// The Medical service (stage-4-medical/medical_api.py) starts only when the file exists and Python 3 is found.
// Otherwise it is skipped and the dashboard shows MED 9300 DEMO. Set PYTHON=/path/to/python to choose an interpreter.
// All values are SIMULATED.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const args = process.argv.slice(2)
const useQnx = args.includes('--qnx')
const MEDICAL_API = 'stage-4-medical/medical_api.py'

/** First Python 3 interpreter that actually runs. The Windows Store `python3` stub fails this check. */
function findPython() {
  const candidates = process.env.PYTHON ? [[process.env.PYTHON]] : [['python3'], ['python'], ['py', '-3']]
  for (const [cmd, ...pre] of candidates) {
    const r = spawnSync(cmd, [...pre, '-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'], { stdio: 'ignore', timeout: 5000 })
    if (r.status === 0) return [cmd, pre]
  }
  return null
}

const procs = [
  ['sim', 'node', ['simulator/src/server.ts', ...(useQnx ? [] : ['--standalone'])]],
  ['agent', 'node', ['ai-agent/src/server.ts']],
  ['ops', 'node', ['rescue-ops/src/server.ts']],
  // A fixed command string through the shell (npm is a .cmd on Windows). No user input reaches it.
  ['dash', 'npm --prefix dashboard run dev', [], { shell: true }],
]

let medicalNote = 'medical skipped (--no-medical)'
if (!args.includes('--no-medical')) {
  const py = existsSync(MEDICAL_API) ? findPython() : null
  if (!existsSync(MEDICAL_API)) medicalNote = `medical skipped (${MEDICAL_API} not found)`
  else if (!py) medicalNote = 'medical skipped (Python 3 not found, set PYTHON=...)'
  else {
    // Run from its own folder so its local imports (alert, incident, triage) resolve.
    procs.push(['med', py[0], [...py[1], '-u', 'medical_api.py'], { cwd: 'stage-4-medical' }])
    medicalNote = `medical :9300 (${[py[0], ...py[1]].join(' ')})`
  }
}

const children = procs.map(([name, cmd, cmdArgs, opts = {}]) => {
  const child = spawn(cmd, cmdArgs, { stdio: ['ignore', 'pipe', 'pipe'], ...opts })
  const out = buf => { for (const line of buf.toString().split(/\r?\n/)) if (line.trim()) console.log(`[${name}] ${line}`) }
  child.stdout.on('data', out)
  child.stderr.on('data', out)
  child.on('error', e => console.log(`[${name}] failed to start: ${e.message}`))
  child.on('exit', code => console.log(`[${name}] exited (${code})`))
  return child
})

console.log(`RUBBLE-X QNX (SIMULATED): ${useQnx ? 'QNX controller on :9000' : 'controller twin on :9000'}, sim :9100, agent :9200, ${medicalNote}, ops :9400, dashboard http://localhost:5173`)
const stop = () => { for (const c of children) c.kill(); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
