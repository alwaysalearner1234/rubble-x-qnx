# Operator Dashboard (Stage 6)

React + TypeScript + Vite + Tailwind + Three.js. It adapts the 6-module HUD and 3D rig from `alwaysalearner1234/rubble-x`. All values are SIMULATED.

```bash
cd dashboard
npm install
npm run dev      # http://localhost:5173
npm run build    # type check + production build
npm test         # pure logic tests (gates, demo agent, medical demo)
```

## Data sources and fallback

Each service has its own link chip in the header. **LIVE** means the dashboard is connected to the real service. **DEMO** means an in-browser stand-in is used, so every panel keeps working when one service is stopped.

| Service | Live source | DEMO fallback |
|---|---|---|
| QNX controller | `ws://localhost:9000/telemetry` and `/control` (HEARTBEAT every 500 ms) | `simulator/src/core/localController.ts` twin, with H-04 scripted at t = 120 s |
| Simulator | `ws://localhost:9100/sensors` | `SensorEngine` fed by the telemetry (live or twin) |
| AI agent | `/api/agent` -> `http://localhost:9200` | `src/lib/demoAgent.ts` (same ranking, planner and HITL rules, no audit log) |
| Medical | `/api/medical` -> `http://localhost:9300` (`GET /alerts`, `PATCH /alerts/{id}`) | `src/lib/medicalDemo.ts` |
| Rescue Ops | `/api/ops` -> `http://localhost:9400` (`GET /state`, `POST /incidents`, `POST /alerts`, `POST /hazards`) | `rescue-ops/src/missionStore.ts` in the browser |

HTTP services go through the Vite proxy (`vite.config.ts`), so no CORS is needed. Override WebSocket URLs with `VITE_QNX_WS` and `VITE_SENSORS_WS`.

The Medical endpoints the dashboard calls (`GET /health`, `GET /alerts`, `PATCH /alerts/{id}`) are the assumed Stage 4 contract. Until the Python service exposes them, the Medical panel stays in DEMO.

## Modules

| Module | File |
|---|---|
| 3D viewport (hexapod / crouch / sphere rig driven by telemetry) | `components/Viewport3D.tsx`, `components/RobotMesh.tsx` |
| Tactical map (A1-C2, H-01..H-04, survivors, trail) | `components/TacticalMap.tsx` |
| QNX telemetry and safety, mode switcher, drive, navigation | `components/QnxPanel.tsx` |
| Global E-STOP and ESTOP_RESET (in the sticky header on every view) | `components/Header.tsx` |
| Multi-sensor bars with STALE badges | `components/SensorPanel.tsx` |
| AI gauges (0-95%), ranking, plan, proximity-gated actions (<= 1.5 m) | `components/AIPanel.tsx`, `lib/gates.ts` |
| HITL approval modal | `components/ApprovalModal.tsx` |
| Medical cards, vitals, clinician approval, handover export | `components/MedicalPanel.tsx`, `lib/report.ts` |
| Rescue ops board, extraction queue, mission timeline | `components/OpsPanel.tsx` |

The dashboard decides only which buttons are enabled. The agent and the QNX controller run their own checks, and E-STOP wins over everything.
