// Ajv validators for the shared schemas (draft 2020-12). Node only.
import Ajv2020 from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import type { HitlApproval, MissionCommand, SensorReadings, Telemetry } from '../../schemas/ts/index.ts'

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false })
const load = (name: string): object =>
  JSON.parse(readFileSync(new URL(`../../schemas/${name}.schema.json`, import.meta.url), 'utf8'))

export type Validation<T> = { ok: true; value: T } | { ok: false; errors: string[] }

function make<T>(name: string): (input: unknown) => Validation<T> {
  const v = ajv.compile<T>(load(name))
  return input => {
    if (v(input)) return { ok: true, value: input }
    return { ok: false, errors: (v.errors ?? []).map(e => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`) }
  }
}

export const validateSensorReadings = make<SensorReadings>('sensor_readings')
export const validateTelemetry = make<Telemetry>('telemetry')
export const validateMissionCommand = make<MissionCommand>('mission_command')
export const validateHitlApproval = make<HitlApproval>('hitl_approval')
