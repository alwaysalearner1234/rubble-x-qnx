# RUBBLE-X QNX: System Architecture

RUBBLE-X QNX is a simulated post-earthquake search-and-rescue digital twin. A native QNX 8.0 controller (running in QEMU) is the safety authority. Every other module is advisory and reaches the robot only through the controller.

All telemetry, sensor values and vitals are **SIMULATED**. This is not a certified safety system or a medical device.

```mermaid
flowchart LR
  subgraph QNX["QNX 8.0 in QEMU (safety authority)"]
    CTRL["Controller<br/>command validation, bounds,<br/>E-STOP, watchdog"]
  end
  AI["AI Rescue Agent<br/>fusion, ranking, mission plans,<br/>HITL gate, audit log"]
  SIM["3D Robot Simulator<br/>rubble world, 3 robot modes,<br/>sensor model"]
  MED["Medical Module<br/>incident record, triage,<br/>clinician review, handover"]
  OPS["Rescue Ops<br/>sectors, assets, hazards,<br/>extraction queue, timeline"]
  DASH["Operator Dashboard<br/>map/3D, HITL modals,<br/>proximity gates, global E-STOP"]

  AI -- "mission_command (REST/WS)" --> CTRL
  DASH -- "mission_command, ESTOP (WS)" --> CTRL
  CTRL -- "telemetry (WS, 10 Hz)" --> SIM
  CTRL -- "telemetry (WS)" --> DASH
  SIM -- "sensor_readings (WS, 5 Hz)" --> AI
  SIM -- "sensor_readings (WS)" --> DASH
  AI -- "survivor_incident (REST)" --> MED
  AI -- "survivor_incident (REST)" --> OPS
  AI -- "hitl_approval PENDING (WS)" --> DASH
  DASH -- "hitl_approval decision (REST)" --> AI
  MED -- "medical_alert (WS)" --> DASH
  MED -- "medical_alert (REST)" --> OPS
  OPS -- "sector/asset/timeline (WS)" --> DASH
```

## Responsibilities

| Module | Owns | Never does |
|---|---|---|
| QNX controller | Pose and velocity limits, E-STOP latch, watchdog, rejection of invalid commands | Trusts a command's origin or approval claim without checking it |
| 3D simulator | World geometry, sensor values with distance decay, comms-loss staleness | Moves the robot on its own. It renders controller telemetry only |
| AI agent | Confidence scoring (0-95%), zone ranking, mission plans, HITL requests, audit log | Sends a consequential command without a recorded approval |
| Medical | Incident record, simulated vitals, clinician-approved triage, handover report | Presents simulated vitals without the label |
| Rescue Ops | Sector states, asset health, hazards, extraction queue, timeline | Changes robot motion |
| Dashboard | Operator view, approvals, global E-STOP | Holds state of its own. It renders module state |

## Safety rules (system-wide)

1. E-STOP latches in the controller. Motion commands are rejected until an explicit `ESTOP_RESET`.
2. No heartbeat within the watchdog timeout (default 2000 ms) forces `SAFE_STOP`.
3. `CLEAR_DEBRIS`, `DELIVER_FIRST_AID` and `ENTER_UNSTABLE_ZONE` need an `approvalId` that the controller has seen approved.
4. Confidence is clamped to 0-95. 100 is never emitted.
5. Sensor values older than the staleness window are marked `STALE`, not hidden.
6. Proximity-gated actions are checked again by the controller, not only the UI.

## Reference mapping (`alwaysalearner1234/rubble-x`)

| This repo | Reference |
|---|---|
| Telemetry, sensor, approval types | `src/types/rubblex.ts` |
| Controller guardrails | `src/simulation/safety.ts` (`applyEmergencyStop`, `canMove`, `canExecute`) |
| Agent advisory logic | `src/sensors/intelligence.ts` |
| Dashboard modules | `src/components/hud/*` |
