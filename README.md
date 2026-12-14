# RUBBLE-X QNX

A post-earthquake search-and-rescue digital twin. A QNX 8.0 controller (C++17, running in QEMU/VMware x86_64) supervises a simulated hexapod-to-sphere rescue robot in a collapsed apartment block. An AI agent proposes actions, and a human operator approves the consequential ones.

> **SIMULATED — Not a Medical Diagnosis. Not a Certified Safety System.**
> Every robot pose, sensor reading, survivor, vital sign and triage result is simulated. Survivor and hazard confidence is illustrative and capped at 95%, never 100%. Do not use any part of this for real rescue or medical decisions.

## Architecture

```
                    ┌──────────────────────────────────────────────┐
                    │  QNX 8.0 guest (x86_64)                      │
                    │  qnx-controller/ + bridge/ (C++17 & Node)    │
                    │  Native IPC · TCP :9001 · WS :9000           │
                    │  E-STOP latch · watchdog · bounds · approvals│
                    │  ws://:9000/control   ws://:9000/telemetry   │
                    └──────▲──────────────────────┬────────────────┘
       mission_command,    │                      │ telemetry 10 Hz
       hitl_approval,      │                      ▼
       HEARTBEAT 2 Hz ┌────┴─────────┐    ┌────────────────────────┐
                      │ AI agent     │◄───┤ Simulator 9100         │
                      │ ai-agent/    │    │ simulator/             │
                      │ :9200 REST/WS│    │ sensor_readings 5 Hz   │
                      └──┬────────┬──┘    └───────────┬────────────┘
        survivor_incident│        │survivor_incident  │
                         ▼        ▼                   │
              ┌───────────────┐ ┌──────────────────┐  │
              │ Medical 9300  │ │ Rescue Ops 9400  │  │
              │ (Python, #5)  ├─► rescue-ops/      │  │
              └───────▲───────┘ └────────▲─────────┘  │
                      │  medical_alert   │            │
                      └──────────┬───────┴────────────┘
                                 │
                      ┌──────────┴───────────────────────────┐
                      │ Operator dashboard 5173  dashboard/  │
                      │ 3D + map · QNX safety · E-STOP       │
                      │ sensors · AI + HITL · medical · ops  │
                      └──────────────────────────────────────┘
```

The QNX controller is the safety authority. It rejects unsafe commands, latches E-STOP, acknowledges control commands over native QNX IPC (`MsgSend`/`MsgReceive`), and stops the robot when the heartbeat goes silent. The agent and the dashboard only propose and display. Message formats are JSON Schema 2020-12 in `schemas/`. See `docs/architecture.md` and `docs/api-contracts.md`.

## Ports

| Port | Service | Folder | Interface |
|---|---|---|---|
| 9000 | QNX WebSocket bridge (or the TypeScript twin with `--standalone`) | `bridge/`, `qnx-controller/`, `simulator/src/core/localController.ts` | `ws://:9000/control`, `ws://:9000/telemetry` |
| 9001 | QNX 8.0 TCP gateway (guest-to-host IPC relay) | `qnx-controller/` | TCP `:9001` (`rubblex_tcp_gateway` -> `rubblex_ipc_server`) |
| 9100 | 3D simulator / sensors | `simulator/` | `ws://:9100/sensors`, `GET /health`, `POST /events` |
| 9200 | AI rescue agent | `ai-agent/` | `GET /health /ranking /plan /audit-log /approvals /incidents`, `POST /incidents /approvals /commands /hazards`, `PATCH /approvals/{id}`, `ws://:9200/events` |
| 9300 | Medical intelligence (Python 3, standard library only) | `stage-4-medical/` | `POST /incidents`, `GET /alerts`, `PATCH /alerts/{id}` (needs `reviewedBy`) |
| 9400 | Rescue Ops | `rescue-ops/` | `GET /state`, `POST /incidents /alerts /hazards`, SSE `/events` |
| 5173 | Operator dashboard | `dashboard/` | Browser UI. Proxies `/api/agent`, `/api/medical`, `/api/ops`, `/api/sim` |

## QNX 8.0 Build, Runtime & Bridge Setup

Verified on **QNX Neutrino RTOS 8.0.0 (`x86_64`)** running in QEMU / VMware (`uname -a` and `pidin` verified):

1. **Cross-Compile for QNX 8.0 (`q++` / QNX SDP 8.0):**
   ```bash
   source ~/qnx800/qnxsdp-env.sh
   cd qnx-controller
   make QNX=1
   ```
   This builds the real-time safety controller, native QNX IPC server (`rubblex_ipc_server`), IPC client (`rubblex_ipc_client`), and TCP gateway (`rubblex_tcp_gateway`).

2. **Start the QNX 8.0 IPC Server & TCP Gateway on the QNX Guest:**
   ```bash
   # On the QNX 8.0 guest (verified via uname -a && pidin):
   /data/home/root/rubblex_ipc_server &
   /data/home/root/rubblex_tcp_gateway &   # listens on TCP port 9001
   ```

3. **Start the Host WebSocket Control Bridge (Port `9000`):**
   ```bash
   cd bridge
   QNX_HOST=<qnx-guest-ip> QNX_PORT=9001 node server.js
   # Exposes ws://localhost:9000/control and relays commands to QNX with real-time ACK responses
   ```

See `docs/qnx-qemu-setup.md` and `docs/evidence/README.md` for full setup steps and captured runtime/connectivity evidence.

## Quickstart (Full Stack)

Node 22.18+ or Node 24 (both strip TypeScript types by default). The services run their `.ts` files directly, with no build step.

```bash
npm run setup        # root + dashboard dependencies
npm run start:all    # controller twin :9000, simulator :9100, agent :9200, medical :9300, ops :9400, dashboard :5173
# open http://localhost:5173
```

With the QNX 8.0 guest and WebSocket bridge already running on `localhost:9000`:

```bash
npm run start:all -- --qnx
```

`start:all` also launches the Medical service (`stage-4-medical/medical_api.py`) when Python 3.8+ is on the PATH. Set `PYTHON=/path/to/python` to choose one, or pass `-- --no-medical` to skip it. Without Python it is skipped, and the dashboard uses its in-browser stand-in and shows `MED 9300 DEMO`. To run it alone: `cd stage-4-medical && python medical_api.py`. Each service has a LIVE/DEMO chip in the header. Any service can be stopped and its panel keeps working on a stand-in.

Single services: `npm run start:sim:standalone`, `npm run start:agent`, `npm run start:agent:local` (offline, in-process controller), `npm run start:rescue-ops`, `npm run start:dashboard`.

## Tests

```bash
npm test
```

This runs, in order:

| Script | What it checks |
|---|---|
| `validate:schemas` | Every `schemas/examples/*.valid.json` passes and every `*.invalid.json` fails |
| `test:sim` | Distance decay, D-02 occlusion, H-03 aftershock, STALE after 3000 ms heartbeat age, schema-valid output, controller twin rules |
| `test:agent` | Confidence 0-95, ranking, HITL gate, hash-chained audit log, QNX client heartbeats, every REST endpoint |
| `test:rescue-ops` | Sector, hazard, incident and extraction queue rules |
| `test:dashboard` | Proximity gates (<= 1.5 m), demo agent, simulated triage |
| `test:e2e` | `tests/e2e-scenario.test.ts`, the full canonical scenario below |
| `build:dashboard` | Type check and production build of the dashboard |

The QNX controller has its own host and QNX test suite: `cd qnx-controller && make test` (any C++17 compiler or `q++`).

### End-to-end scenario (`tests/e2e-scenario.test.ts`)

It runs on a fake mission clock across the controller twin, sensor engine, agent service (HTTP), Rescue Ops (HTTP) and a mock of the Medical contract:

1. Deploy, B2 ranked first and B3 second.
2. CRAWLING sweep to Survivor 1. Confidence rises and stays at or below 95%. `SIGNAL_MARKED` is forwarded to Medical and Rescue Ops.
3. H-03 aftershock (t = 90 s): instability +2 in B2. The agent advises SPHERICAL. `ENTER_UNSTABLE_ZONE` is held by the agent and refused by the controller without approval.
4. H-04 comms loss (t = 120 s): watchdog `SAFE_STOP`, all sensors `STALE`, reset refused until the heartbeat returns, then an operator `ESTOP_RESET`.
5. Clinician approves URGENT_YELLOW through `PATCH /alerts/{id}`. First aid needs approval and is within 1.5 m.
6. D-02 hides Survivor 2 from thermal until an approved `CLEAR_DEBRIS`. Survivor 2 is marked. The extraction queue orders Survivor 1 then Survivor 2.
7. Global E-STOP halts and blocks motion. `velocity = 5.0` is rejected with `VELOCITY_OUT_OF_BOUNDS`. The audit log chain verifies.

## Status

| Part | State |
|---|---|
| Schemas, contracts, scenario (Stage 1) | Done |
| QNX 8.0 controller, IPC, TCP gateway & WebSocket bridge (Stage 2A) | Done (#2, PR #24 merged). Verified live on QNX 8.0.0 (`uname -a`, `pidin`, port `9001` gateway, port `9000` WS ACK, controller tests passing) |
| Simulator (Stage 2B) | Done |
| AI agent and service layer (Stage 3) | Done (#4) |
| Medical service (Stage 4) | Done (#5). Verified live with the dashboard (chip LIVE, alert, clinician review) |
| Rescue Ops (Stage 5) | Done (#6) |
| Dashboard (Stage 6) | Done (#7) |
| Validation and evidence (Stage 7) | 107 automated tests, QNX runtime proof & docs done; final `< 3 min` demo video link pending in `docs/evidence/README.md` (#8) |

## Team & Contributions

| Name | Role & Key Contributions |
|---|---|
| **Lidiya** (`@alwaysalearner1234`) | **Tech Lead & System Architect** — JSON Schema 2020-12 contracts (`schemas/`), deterministic C++17 safety controller core, 3D simulator & sensor engine, AI ranking/audit core, unified React/Three.js operator dashboard, 107-test validation suite, and repository integration |
| **Charan** | **QNX 8.0 RTOS & IPC Lead (`#2`, PR #24)** — QNX 8.0 native IPC server/client (`MsgSend`/`MsgReceive`), TCP gateway (port `9001`), WebSocket control bridge (`bridge/`, port `9000`), command ACK handling, and live QNX 8.0 runtime/connectivity/controller test evidence |
| **Avni Uraon** | **AI Agent & Dashboard Integration (`#4`, `#7`)** — AI rescue agent ingestion pipeline, REST/WebSocket service layer (`ai-agent/`, port `9200`), and operator dashboard telemetry/HITL components |
| **Kinster** | **Medical Intelligence Lead (`#5`)** — Python 3 medical triage microservice (`stage-4-medical/`, port `9300`) with `POST /incidents`, `GET /alerts`, clinician review enforcement (`PATCH /alerts/{id}`), and simulation safety banners |
| **Raghvendra Dubey** | **Rescue Operations Lead (`#6`)** — Rescue Ops sector-tracking, hazard/incident ingestion, and survivor extraction queue microservice (`rescue-ops/`, port `9400`) with real-time SSE updates |

## Docs

- [Architecture](docs/architecture.md), [API contracts](docs/api-contracts.md), [schemas](schemas/)
- [QNX 8.0 + QEMU setup](docs/qnx-qemu-setup.md) and [evidence checklist](docs/evidence/README.md)
- Per-service READMEs: [simulator](simulator/README.md), [ai-agent](ai-agent/README.md), [rescue-ops](rescue-ops/README.md), [dashboard](dashboard/README.md)

Reference prototype: [rubble-x](https://github.com/alwaysalearner1234/rubble-x). Licence: MIT.

> **SIMULATED — Not a Medical Diagnosis. Not a Certified Safety System.**
