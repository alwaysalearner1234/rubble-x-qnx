# Stage 5 — Rescue Operations & Mission Coordination

This module is the Stage 5 domain service for `rubble-x-qnx`. It is framework-free TypeScript using Node's built-in HTTP server. All values are simulated. It does **not** issue robot motion commands and is not a certified safety, structural-engineering, or medical system.

## Scope implemented

- Canonical demo sectors A1, A2, B1, B2, B3 and C2 with the required states.
- Robot / pod asset assignment and battery, health, link-quality telemetry.
- Hazard reporting, severity-based operator escalation, acknowledgement and resolution.
- Survivor incident intake using the shared schema's envelope and confidence ceiling (0–95).
- Extraction queue with clinician triage as the primary ordering factor; confidence is only a deterministic tie-breaker.
- Ordered event timeline from discovery through extraction and simulated medical handover.
- REST endpoints and a Server-Sent Events stream for dashboard integration.
- In-memory state is intentional for the hackathon simulation; persistence and production authentication are not included.

## Run

From repository root:

```bash
npm install
# Add the two scripts from rescue-ops/package-scripts.json to the root package.json
npm run test:rescue-ops
npm run start:rescue-ops
```

Default base URL: `http://localhost:9400`. Set `RESCUE_OPS_PORT` to override it.

## REST API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Service health |
| GET | `/state` | Complete mission state snapshot |
| GET | `/sectors`, `/assets`, `/hazards` | Operations state |
| GET | `/incidents`, `/extractions`, `/timeline` | Survivor workflow |
| GET | `/events` | Live SSE stream; initial snapshot then domain events |
| PATCH | `/sectors/:id` | `{ "state": "ACTIVE_SEARCH", "searchedPercent": 25 }` |
| POST | `/assets/:id/assign` | `{ "sectorId": "B2" }` |
| PATCH | `/assets/:id` | `{ "battery": 78, "health": 96, "linkQuality": 91, "timestampMs": 1234 }` |
| POST | `/hazards` | Create a hazard; HIGH/CRITICAL raises operator escalation and blocks sector |
| POST | `/hazards/:id/acknowledge` | `{ "operator": "operator-1" }` |
| POST | `/hazards/:id/resolve` | Resolve an acknowledged hazard |
| POST | `/incidents` | Accept a shared `SurvivorIncident` |
| PATCH | `/incidents/:id` | `{ "status": "CONFIRMED" }` |
| POST | `/alerts` | Accept a shared `MedicalAlert` |
| PATCH | `/extractions/:incidentId` | `{ "status": "PREPARING" }` |
| POST | `/notes` | `{ "message": "Operator note", "severity": "INFO" }` |

### Example: survivor discovery

```bash
curl -X POST http://localhost:9400/incidents ^
  -H "Content-Type: application/json" ^
  -d "{\"schemaVersion\":\"1.0\",\"simulated\":true,\"timestampMs\":12000,\"incidentId\":\"survivor-1\",\"status\":\"CONFIRMED\",\"position\":[6,0,-4],\"sectorId\":\"B2\",\"confidence\":88,\"evidence\":[\"THERMAL\",\"ACOUSTIC\",\"CO2\"],\"confirmedByOperator\":true}"
```

### Example: medical triage

```bash
curl -X POST http://localhost:9400/alerts ^
  -H "Content-Type: application/json" ^
  -d "{\"schemaVersion\":\"1.0\",\"simulated\":true,\"timestampMs\":15000,\"alertId\":\"alert-1\",\"incidentId\":\"survivor-1\",\"triage\":\"URGENT_YELLOW\",\"clinicianApproved\":true,\"label\":\"SIMULATED — Not a Medical Diagnosis\"}"
```

## Safety and integration boundaries

- Rescue Ops owns operational bookkeeping only: sectors, assets, hazards, extraction queue and timeline.
- This module never calls `/control`, sends `MissionCommand`, changes robot pose/velocity, or bypasses QNX.
- A sector with an active CRITICAL hazard cannot enter `ACTIVE_SEARCH`. A sector cannot become `CLEARED` while any linked hazard remains active.
- HIGH/CRITICAL hazards mark the sector `HAZARD_BLOCKED` and create a CRITICAL timeline event for operator escalation. Acknowledgement is recorded separately from resolution.
- Extraction triage is operational prioritization, not autonomous medical decision-making. Unapproved triage remains visibly advisory in the timeline.
- Every incident/alert must be `simulated: true`; incident confidence above 95 and a missing medical disclaimer are rejected.
- State is in-memory and resets on service restart. The demo must not imply durable records.

## Dashboard wiring

The API exposes `/events` as SSE to make live updates easy without adding a WebSocket dependency to this scaffold. The Stage 6 dashboard can subscribe to it and render `sector.updated`, `asset.updated`, `hazard.updated`, `incident.updated`, `queue.updated`, and `timeline.appended`. If the team later adds a shared WS gateway, forward the same event payloads over that gateway.

## Known follow-up for team integration

The current `docs/api-contracts.md` defines `/incidents` and `/alerts` on the 9400 Rescue Ops service but does not yet specify sector/asset/hazard/extraction paths. This module documents those additions. Coordinate the exact route/event naming with the API-contract owner before merging; keep the existing incident and alert contracts unchanged.
