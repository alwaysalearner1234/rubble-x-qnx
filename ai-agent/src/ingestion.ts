
// Runtime validation for incoming simulated rescue messages.

import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'

import type {
  MissionCommand,
  SensorReadings,
  SurvivorIncident,
} from '../../schemas/ts/index.ts'

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] }

const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  strictRequired: false,
})

function loadSchema(name: string): object {
  return JSON.parse(
    readFileSync(
      new URL(`../../schemas/${name}.schema.json`, import.meta.url),
      'utf8',
    ),
  ) as object
}

const validateSensor = ajv.compile<SensorReadings>(
  loadSchema('sensor_readings'),
)

const validateIncident = ajv.compile<SurvivorIncident>(
  loadSchema('survivor_incident'),
)

const validateCommand = ajv.compile<MissionCommand>(
  loadSchema('mission_command'),
)

function validate<T>(
  validator: ValidateFunction<T>,
  input: unknown,
): ValidationResult<T> {
  if (validator(input)) {
    return { ok: true, value: input }
  }

  const errors = (validator.errors ?? []).map(
    error =>
      `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`,
  )

  return {
    ok: false,
    errors: errors.length > 0 ? errors : ['Unknown validation error'],
  }
}

export function validateSensorReadings(
  input: unknown,
): ValidationResult<SensorReadings> {
  return validate(validateSensor, input)
}

export function validateSurvivorIncident(
  input: unknown,
): ValidationResult<SurvivorIncident> {
  return validate(validateIncident, input)
}

export function validateMissionCommand(
  input: unknown,
): ValidationResult<MissionCommand> {
  const probe =
    typeof input === 'object' &&
    input !== null &&
    !('approvalId' in input)
      ? { ...input, approvalId: 'pending' }
      : input

  const result = validate(validateCommand, probe)

  if (!result.ok) {
    return result
  }

  return {
    ok: true,
    value: input as MissionCommand,
  }
}
