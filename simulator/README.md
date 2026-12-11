# Simulator (Stage 2B)

Multi-modal sensor simulation for the "Collapsed Apartment Block" scenario (`docs/demo-scenario.md`). All values are SIMULATED.

It subscribes to QNX telemetry (`ws://localhost:9000/telemetry`) and publishes `sensor_readings` on `ws://localhost:9100/sensors` at 5 Hz. Robot position, heading, velocity and mode come only from that telemetry.

| Path | Purpose |
|---|---|
| `src/core/scenario.ts` | Sectors A1-C2, survivors, decoy, hazards H-01..H-04, debris D-02 |
| `src/core/sensorModel.ts` | Thermal, acoustic, CO2, LiDAR, instability. Distance decay, D-02 thermal occlusion, H-03 aftershock |
| `src/core/engine.ts` | Telemetry in, `sensor_readings` out. Tags every modality `STALE` when the heartbeat age is over 3000 ms |
| `src/core/localController.ts` | TypeScript twin of `qnx-controller/` for `--standalone`, demo mode and tests. Not the safety authority |
| `src/core/demoRuntime.ts` | Twin controller + engine with an injected clock. Also used by the dashboard demo mode |
| `src/core/navigator.ts` | Waypoint steering built from `TURN`/`MOVE` |
| `src/controllerBridge.ts` | `ws://:9000/control` and `/telemetry` around the twin (standalone only) |
| `src/server.ts` | The 9100 service, `GET /health`, `POST /events`, `POST /reset` (standalone) |

## Run

```bash
npm run start:sim              # against the QNX controller on ws://localhost:9000
npm run start:sim:standalone   # also starts a local controller twin on 9000 (no QEMU needed)
npm run test:sim
```

Options: `--port 9100`, `--qnx ws://host:9000`, `--qnx-port 9000`.

## Behaviour

- Sources: Survivor 1 `[6,0,-4]` (34 C, 52 dB, 1250 ppm at the source), Survivor 2 `[18,0,4]` (48 dB, thermal hidden by D-02), decoy `[-4,0,22]` (36 C, no acoustic or CO2). Values decay with distance (`(1 - d/r)^1.5`).
- Occlusion: D-02 blocks thermal from Survivor 2 until a `CLEAR_DEBRIS` is accepted. Acoustic and CO2 are muffled, not blocked.
- Staleness: heartbeat age = mission time minus `controller.lastHeartbeatMs`, plus time since the last frame. Above 3000 ms every modality keeps its last value and `updatedAtMs` and gets status `STALE`.
- H-03 (t = 90 s, 20 s) adds 2 to the instability index inside B2. H-04 (t = 120 s, 10 s) drops the heartbeat in standalone mode, so the twin enters `SAFE_STOP` and sensors go `STALE`.
- The simulator publishes nothing until the first telemetry frame arrives.

## Telling the simulator about cleared debris

The controller does not report scene changes. When a `CLEAR_DEBRIS` is accepted, send `POST http://localhost:9100/events` with `{"event":"DEBRIS_CLEARED","id":"D-02"}`. The AI agent service does this automatically. In standalone mode the bridge does it itself.
