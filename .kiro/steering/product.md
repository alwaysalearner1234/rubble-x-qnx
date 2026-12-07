# RUBBLE-X QNX: Product

RUBBLE-X QNX is a simulated post-earthquake search-and-rescue digital twin. A QNX 8.0 controller in QEMU supervises a virtual hexapod-to-sphere rescue robot. An AI agent proposes actions, and a human operator approves consequential ones.

## Non-negotiable rules

- All telemetry, sensor and medical values are SIMULATED and labelled so. Vitals carry `SIMULATED — Not a Medical Diagnosis`.
- Survivor and hazard confidence is 0-95%. Never 100%.
- Consequential actions (entering unstable zones, first-aid delivery, debris clearance) need recorded human approval.
- E-STOP latches in the QNX controller and wins over every other command.
- This is not a certified safety system or medical device. Do not claim it is.
