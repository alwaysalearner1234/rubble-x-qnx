# AI Rescue Agent (Stage 3, Lidiya's part)

TypeScript (Node 24, runs `.ts` directly). Advisory logic only: it ranks zones, builds plans and sends commands through a `QnxClient`. The QNX controller still validates everything.

| File | Purpose |
|---|---|
| `src/confidence.ts` | Fuses thermal, acoustic, CO2 and (for hazard) instability/LiDAR into integer scores **0-95**. 100 is never produced. Stale or errored sensors are ignored and lower the score |
| `src/zones.ts` | Ranks sectors by `priority = survivor - 0.25*hazard - 0.5*distance`. Cleared and hazard-blocked sectors are excluded |
| `src/planner.ts` | Builds a mission plan: mode suggestion (CRAWLING/ADAPTIVE/SPHERICAL), `SET_MODE`, gated `ENTER_UNSTABLE_ZONE`, `MOVE` |
| `src/hitl.ts` | Approval gate. Requests are `PENDING`, decisions are final, approvals expire (default 60 s) and need a named `decidedBy` |
| `src/agent.ts` | `dispatch()` sends safe commands now and holds `ENTER_UNSTABLE_ZONE`, `DELIVER_FIRST_AID`, `CLEAR_DEBRIS` for a human. `resolve()` applies the decision |
| `src/auditLog.ts` | Append-only, hash-chained, deep-frozen log of reasoning and decisions. `verifyChain()` detects edits |

Reference: `alwaysalearner1234/rubble-x` `src/sensors/intelligence.ts`, `src/components/hud/AIIntelPanel.tsx`, `ConfirmationModal.tsx`.

## Run tests

```bash
npm run test:agent
```

## Service layer (port 9200)

```bash
npm run start:agent          # live: ws://localhost:9000 (QNX), simulator on 9100, Medical 9300, Rescue Ops 9400
npm run start:agent:local    # offline: in-process controller twin, no QEMU or simulator needed
```

| File | Purpose |
|---|---|
| `src/qnxClient.ts` | `WsQnxClient` for `ws://localhost:9000/control` and `/telemetry`: sends `{"type":"HEARTBEAT","timestampMs":n}` every 500 ms, forwards `MissionCommand` and `HitlApproval`, resolves controller acks. `LocalQnxClient` is the in-process fallback |
| `src/server.ts` | HTTP + WebSocket service |
| `src/survey.ts` | SIMULATED stand-off survey that seeds the ranking before live scans |

| Endpoint | Purpose |
|---|---|
| `GET /health`, `/ranking`, `/plan`, `/audit-log` (with `chainValid`), `/incidents`, `/approvals[?status=pending]` | State for the dashboard |
| `POST /incidents` | `survivor_incident`, or `{ camera, sensors }` snapshots. Marked survivors are forwarded to Medical `:9300/incidents` and Rescue Ops `:9400/incidents`. Downstream failures are reported, not fatal |
| `POST /approvals` | `{ command, reasoning }`. Holds a consequential command and returns a `PENDING` `hitl_approval` |
| `PATCH /approvals/:id` | `{ decision: "APPROVED" \| "REJECTED", decidedBy, note? }`. Approved commands go to QNX with the `approvalId`. Decisions are final (409 on repeat) |
| `POST /commands` | `{ command, reasoning? }`. Safe commands go to QNX now, consequential ones are held |
| `POST /hazards` | `{ hazardId, type, sectorId, durationMs? }`. An active `AFTERSHOCK` lifts that sector's hazard confidence to at least 60% (still max 95), so the plan advises SPHERICAL and gates `ENTER_UNSTABLE_ZONE`. The dashboard sends H-03 here |
| `POST /faults/comms-loss` | `{ durationMs }` pauses agent heartbeats to demo H-04 |
| `WS /events` | `snapshot`, `incident`, `approval`, `command` events |

`DELIVER_FIRST_AID` and `CLEAR_DEBRIS` are refused beyond 1.5 m of their target (`422 OUT_OF_RANGE`) both when requested and when approved. The QNX controller still performs its own checks.

Environment: `AGENT_PORT`, `QNX_URL`, `SIM_URL`, `MEDICAL_URL`, `OPS_URL`.

## Not done yet

- The log is in memory unless a JSONL path is passed. The hash chain proves tampering within a file but is not signed.
- Scoring weights and thresholds are illustrative and untuned.
- No authentication. This is a local simulation service.