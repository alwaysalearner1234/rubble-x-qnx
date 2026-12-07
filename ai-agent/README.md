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

## Not done yet

- Transport: no WebSocket/REST client to QNX, no HTTP API for the dashboard. `QnxClient` is an interface with a test stub.
- No ingestion of camera snapshots or incident reports (only sensor readings and zone state).
- The log is in memory unless a JSONL path is passed. The hash chain proves tampering within a file but is not signed.
- Scoring weights and thresholds are illustrative and untuned.
