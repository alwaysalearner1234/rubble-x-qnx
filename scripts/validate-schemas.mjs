// Validates schemas/examples/*.valid.json (must pass) and *.invalid.json (must fail).
import fs from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020.js'

const dir = 'schemas'
const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false })
const validators = {}
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.schema.json'))) {
  const name = f.replace('.schema.json', '')
  validators[name] = ajv.compile(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
}
let failures = 0
for (const f of fs.readdirSync(path.join(dir, 'examples')).sort()) {
  const m = f.match(/^(.+?)(?:\.[^.]+)?\.(valid|invalid)\.json$/)
  if (!m) continue
  const validate = validators[m[1]]
  if (!validate) { console.error(`FAIL ${f}: no schema ${m[1]}`); failures++; continue }
  const ok = validate(JSON.parse(fs.readFileSync(path.join(dir, 'examples', f), 'utf8')))
  const expected = m[2] === 'valid'
  console.log(`${ok === expected ? 'PASS' : 'FAIL'} ${f}`)
  if (ok !== expected) { failures++; if (expected) console.error(validate.errors) }
}
process.exit(failures ? 1 : 0)

