# Stage 5 integration checklist

- [ ] Confirm port 9400 is reserved for Rescue Ops in the team runtime.
- [ ] Keep `POST /incidents` and `POST /alerts` compatible with `schemas/ts/index.ts`.
- [ ] Connect AI agent incident POST to this service.
- [ ] Connect Medical module alert POST to this service.
- [ ] Connect dashboard to `GET /state` and `/events` (or forward events through the team's WebSocket gateway).
- [ ] Feed robot telemetry to `PATCH /assets/ROBOT-01`; map QNX `battery`, `linkQuality`, and controller fault. `health` is a simulated asset-health percentage until the controller publishes a health field.
- [ ] Do not let dashboard or Rescue Ops call QNX motion endpoints directly.
- [ ] Add persistence only if the team agrees; current in-memory store is appropriate for a single-process demo.
