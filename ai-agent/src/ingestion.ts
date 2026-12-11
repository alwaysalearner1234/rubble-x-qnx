
// Runtime validation for incoming simulated rescue messages.

import Ajv2020 from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'

import type {
  MissionCommand,
  SensorReadings,
  SurvivorIncident,
} from '../../schemas/ts/index.ts'

// A validation operation has two possible outcomes:
// either valid data, or a list of validation errors.
export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] }

// Create one AJV validator instance.
const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  strictRequired: false,
})

// Load the existing shared JSON schemas.
const sensorSchema = JSON.parse(
  readFileSync(
    new URL('../../schemas/sensor_readings.schema.json', import.meta.url),
    'utf8',
  ),
)

const incidentSchema = JSON.parse(
  readFileSync(
    new URL('../../schemas/survivor_incident.schema.json', import.meta.url),
    'utf8',
  ),
)

// Compile schemas once when this module is loaded.
const validateSensor = ajv.compile<SensorReadings>(sensorSchema)
const validateIncident = ajv.compile<SurvivorIncident>(incidentSchema)
const validateCommand = ajv.compile<MissionCommand>(JSON.parse(
  readFileSync(new URL('../../schemas/mission_command.schema.json', import.meta.url), 'utf8'),
))

// Common validation helper.
function validate<T>(
  validator: ReturnType<typeof ajv.compile<T>>,
  input: unknown,
): ValidationResult<T> {
  if (validator(input)) {
    return { ok: true, value: input }
  }

  const errors = validator.errors?.map(
    error => `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`,
  ) ?? ['Unknown validation error']

  return { ok: false, errors }
}

// Validate incoming sensor messages.
export function validateSensorReadings(
  input: unknown,
): ValidationResult<SensorReadings> {
  return validate(validateSensor, input)
}

// Validate incoming survivor incident reports.
export function validateSurvivorIncident(
  input: unknown,
): ValidationResult<SurvivorIncident> {
  return validate(validateIncident, input)
}

// Validate a mission command. Consequential commands carry no approvalId until a human decides, so a placeholder
// is used for the schema check only.
export function validateMissionCommand(input: unknown): ValidationResult<MissionCommand> {
  const probe = typeof input === 'object' && input !== null && !('approvalId' in input) ? { ...input, approvalId: 'pending' } : input
  const result = validate(validateCommand, probe)
  return result.ok ? { ok: true, value: input as MissionCommand } : result
}
