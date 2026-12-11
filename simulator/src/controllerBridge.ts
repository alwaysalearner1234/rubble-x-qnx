import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'

import {
  Ajv2020,
  type ValidateFunction,
} from 'ajv/dist/2020.js'

import { WebSocket, WebSocketServer } from 'ws'

import type {
  HitlApproval,
  MissionCommand,
  SensorReadings,
  Telemetry,
} from '../../schemas/ts/index.ts'

import type { DemoRuntime } from './core/demoRuntime.ts'

const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  strictRequired: false,
})

function load(name: string): object {
  const schemaPath = new URL(
    `../../schemas/${name}.schema.json`,
    import.meta.url,
  )

  return JSON.parse(
    readFileSync(schemaPath, 'utf8'),
  ) as object
}

export type Validation<T> =
  | {
      ok: true
      value: T
    }
  | {
      ok: false
      errors: string[]
    }

function make<T>(
  name: string,
): (input: unknown) => Validation<T> {
  const validator: ValidateFunction<T> =
    ajv.compile<T>(load(name))

  return (input: unknown): Validation<T> => {
    if (validator(input)) {
      return {
        ok: true,
        value: input,
      }
    }

    const errors = (validator.errors ?? []).map(
      error =>
        `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`,
    )

    return {
      ok: false,
      errors: errors.length
        ? errors
        : ['Unknown validation error'],
    }
  }
}

export const validateSensorReadings =
  make<SensorReadings>('sensor_readings')

export const validateTelemetry =
  make<Telemetry>('telemetry')

export const validateMissionCommand =
  make<MissionCommand>('mission_command')

export const validateHitlApproval =
  make<HitlApproval>('hitl_approval')

export interface Bridge {
  port: number
  close(): Promise<void>
}

export interface ControllerBridgeOptions {
  port: number
  runtime: DemoRuntime
  clock?: () => number
  telemetryMs?: number
  onAccepted?: (command: MissionCommand) => void
}

export async function startControllerBridge(
  opts: ControllerBridgeOptions,
): Promise<Bridge> {
  const now = opts.clock ?? Date.now
  const telemetryMs = opts.telemetryMs ?? 50

  const http: Server = createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, {
        'content-type': 'application/json',
      })

      res.end(
        JSON.stringify({
          ok: true,
          simulated: true,
          service: 'local-controller',
        }),
      )

      return
    }

    res.writeHead(404)
    res.end()
  })

  const control = new WebSocketServer({
    noServer: true,
  })

  const telemetry = new WebSocketServer({
    noServer: true,
  })

  let closed = false

  http.on('upgrade', (req, socket, head) => {
    const path = new URL(
      req.url ?? '/',
      'http://localhost',
    ).pathname

    if (path === '/control') {
      control.handleUpgrade(req, socket, head, ws => {
        control.emit('connection', ws, req)
      })

      return
    }

    if (path === '/telemetry') {
      telemetry.handleUpgrade(req, socket, head, ws => {
        telemetry.emit('connection', ws, req)
      })

      return
    }

    socket.destroy()
  })

  control.on('connection', ws => {
    ws.on('message', raw => {
      if (closed) return

      let message: unknown

      try {
        message = JSON.parse(raw.toString())
      } catch {
        return
      }

      if (!message || typeof message !== 'object') {
        return
      }

      const frame = message as Record<string, unknown>

      if (frame.type === 'HEARTBEAT') {
        opts.runtime.heartbeat(now())
        return
      }

      if (typeof frame.approvalId === 'string') {
        const result = validateHitlApproval(message)

        if (result.ok) {
          opts.runtime.approve(result.value)
        }

        return
      }

      const result = validateMissionCommand(message)

      if (!result.ok) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              commandId:
                typeof frame.commandId === 'string'
                  ? frame.commandId
                  : '',
              accepted: false,
              reason: 'MALFORMED',
            }),
          )
        }

        return
      }

      const command = result.value
      const ack = opts.runtime.handle(command, now())

      if (ack.accepted) {
        opts.onAccepted?.(command)
      }

      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(ack))
      }
    })
  })

  const timer = setInterval(() => {
    if (closed) return

    const timestamp = now()

    opts.runtime.advance(timestamp)

    const frame = opts.runtime.telemetry(timestamp)
    const result = validateTelemetry(frame)

    if (!result.ok) {
      console.error(
        'Controller telemetry failed validation:',
        result.errors,
      )

      return
    }

    const payload = JSON.stringify(result.value)

    for (const client of telemetry.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload)
      }
    }
  }, telemetryMs)

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject)
    http.listen(opts.port, '127.0.0.1', resolve)
  })

  const address = http.address()

  if (!address || typeof address === 'string') {
    clearInterval(timer)
    throw new Error(
      'Could not determine controller bridge port',
    )
  }

  return {
    port: address.port,

    close: async (): Promise<void> => {
      if (closed) return

      closed = true

      clearInterval(timer)

      for (const client of control.clients) {
        client.terminate()
      }

      for (const client of telemetry.clients) {
        client.terminate()
      }

      await Promise.all([
        new Promise<void>(resolve => {
          control.close(() => resolve())
        }),

        new Promise<void>(resolve => {
          telemetry.close(() => resolve())
        }),

        new Promise<void>(resolve => {
          if (!http.listening) {
            resolve()
            return
          }

          http.close(() => resolve())
        }),
      ])
    },
  }
}