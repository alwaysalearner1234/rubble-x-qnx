# Canonical Demo Scenario: "Collapsed Apartment Block"

All coordinates are SIMULATED scene metres `[x, y, z]`. Origin is the staging point at the street edge. World bounds are x, z in [-30, 30].

## Layout

| Sector | Area (x, z) | Initial state | Notes |
|---|---|---|---|
| A1 | [-30, -10] x [-30, -10] | UNSEARCHED | Open street rubble, easy access |
| A2 | [-10, 10] x [-30, -10] | CLEARED at start | Staging lane |
| B1 | [-30, -10] x [-10, 10] | HAZARD_BLOCKED | Leaning wall, instability 7/10 |
| B2 | [-10, 10] x [-10, 10] | UNSEARCHED | Collapsed slab, void with 0.8 m clearance, **Survivor 1** |
| B3 | [10, 30] x [-10, 10] | UNSEARCHED | Stairwell debris, **Survivor 2** |
| C2 | [-10, 10] x [10, 30] | UNSEARCHED | Rear courtyard, **decoy heat source** |

## Trapped survivors

| ID | Position | Access | Evidence | Simulated vitals |
|---|---|---|---|---|
| Survivor 1 | [6, 0, -4] | Void under slab, needs CRAWLING/ADAPTIVE crouch, 0.8 m clearance | Thermal 34 C, acoustic 52 dB, CO2 1250 ppm | HR 112, RR 24, conscious, leg entrapment |
| Survivor 2 | [18, 0, 4] | Behind loose debris pile D-02, needs clearance (HITL) | Acoustic 48 dB (occluded thermal) | HR 96, RR 18, conscious |
| Decoy | [-4, 0, 22] | Open | Thermal 36 C, no acoustic, no CO2 | n/a (warm pipe) |

## Hazards

| ID | Type | Position | Effect |
|---|---|---|---|
| H-01 | Unstable wall | [-18, 0, 0] | Instability 7. Entering needs HITL approval. SPHERICAL advised |
| H-02 | Loose debris D-02 | [16, 0, 4] | Blocks Survivor 2. Clearing needs HITL and the gripper pod within 1.5 m |
| H-03 | Aftershock | t = 90 s | Instability +2 in B2 for 20 s. Raises operator alert |
| H-04 | Comms degradation | t = 120 s for 10 s | Link drops. Sensors go STALE, watchdog trips SAFE_STOP |

## Scripted run (about 2.5 min)

1. Deploy from [0, 0, 0]. Mission starts in A2.
2. Agent ranks B2 first (thermal + acoustic + CO2 agree), B3 second.
3. Robot sweeps toward B2 in CRAWLING mode. Confidence rises (capped at 95%).
4. Survivor 1 scan is marked `SIGNAL MARKED`. A medical incident record is created.
5. Aftershock (H-03). Operator alert fires. Agent suggests SPHERICAL transit. Operator approves entering the unstable zone.
6. Comms loss (H-04). Controller enters `SAFE_STOP`, sensors show `STALE`. Link restores and the operator resets.
7. Clinician reviews, approves triage (Survivor 1: URGENT/YELLOW), requests ambulance.
8. Operator approves first-aid pod delivery within 1.5 m of Survivor 1.
9. Robot moves to B3. Operator approves clearing D-02. Survivor 2 is marked.
10. Extraction queue orders Survivor 1 then Survivor 2. Handover report generated.
11. Operator fires global E-STOP to demonstrate override. An invalid command (velocity 5 m/s) is rejected.

