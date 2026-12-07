# API Contracts

Schemas live in `schemas/` (JSON Schema 2020-12), with matching TypeScript (`schemas/ts/index.ts`) and C++17 (`schemas/cpp/rubblex_schemas.hpp`) types. Every message carries `schemaVersion: "1.0"`, `simulated: true` and `timestampMs`. Receivers must reject messages that fail validation.

Run `npm install && npm run validate:schemas` to check the schemas against `schemas/examples/` (`*.valid.json` must pass, `*.invalid.json` must fail).

## Transport

| Link | Transport | Rate |
|---|---|---|
| Any client -> QNX controller | WebSocket `ws://<qemu-host>:9000/control` (JSON text frames) | on demand |
| QNX controller -> clients | WebSocket `ws://<qemu-host>:9000/telemetry` | 10 Hz |
| Simulator -> agent / dashboard | WebSocket `ws://<host>:9100/sensors` | 5 Hz |
| Agent REST | `http://<host>:9200` | on demand |
| Medical REST | `http://<host>:9300` | on demand |
| Rescue Ops REST | `http://<host>:9400` | on demand |
| Heartbeat | `{"type":"HEARTBEAT","timestampMs":n}` on `/control` every 500 ms | 2 Hz |

Inside QNX, the controller process uses native message passing (`MsgSend`/`MsgReceive` on a named channel `rubblex/ctrl`) between the network bridge and the supervisor. The bridge converts WebSocket JSON to `mission_command` structs and the supervisor never parses JSON.

## Message flows

| Message | Producer | Consumers | Channel |
|---|---|---|---|
| `telemetry` | QNX controller | simulator, dashboard, agent | WS `/telemetry` |
| `sensor_readings` | simulator | agent, dashboard | WS `/sensors` |
| `mission_command` | agent, dashboard | QNX controller | WS `/control` |
| `survivor_incident` | agent | medical, rescue ops, dashboard | `POST /incidents`, WS broadcast |
| `medical_alert` | medical | rescue ops, dashboard | `POST /alerts`, WS broadcast |
| `hitl_approval` | agent (PENDING), dashboard (decision) | dashboard, agent, controller | `POST /approvals`, `PATCH /approvals/{id}` |

## Controller responses

The controller answers each `mission_command` on `/control` with an ack:

```json
{ "commandId": "cmd-0042", "accepted": false, "reason": "VELOCITY_OUT_OF_BOUNDS" }
```

Reject reasons: `MALFORMED`, `ESTOP_LATCHED`, `SAFE_STOP_ACTIVE`, `VELOCITY_OUT_OF_BOUNDS`, `POSE_OUT_OF_BOUNDS`, `NOT_DEPLOYED`, `APPROVAL_MISSING`, `APPROVAL_NOT_GRANTED`, `MODE_NOT_ALLOWED`.

## Limits (defaults, configurable in the controller)

| Limit | Value |
|---|---|
| Max velocity | 1.0 m/s (0.5 m/s in SPHERICAL transit near hazards) |
| Max turn rate | 1.0 rad/s |
| World bounds | x, z in [-30, 30] m, y in [0, 5] m |
| Watchdog timeout | 2000 ms |
| Sensor staleness window | 3000 ms |

## Versioning

Additive changes keep `schemaVersion` `1.x`. A breaking change bumps the major version, and receivers reject unknown majors.
