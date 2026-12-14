# Demo Script (target 2:40, hard limit under 3:00)

Recording plan for the competition video. All robot, sensor and medical data is SIMULATED, and the video must say so.

## Before recording

1. Boot QNX 8.0 in QEMU and copy `rubblex_ctrl` to the guest (`docs/qnx-qemu-setup.md`). Have one terminal ready on the guest.
2. Start the stack:
   - With the QNX bridge from #2: `npm run start:all -- --qnx`
   - Without it: `npm run start:all` (TypeScript controller twin on 9000). Say "controller twin" on screen, not "QNX".
3. Start the Medical service (#5) on 9300 if it is ready. Otherwise the panel shows `MED 9300 DEMO`.
4. Open `http://localhost:5173`, view **All modules**, browser at 1920x1080, zoom 90%.
5. The mission clock starts at **Deploy**. H-03 (aftershock) fires at mission 90 s and H-04 (comms loss) at mission 120 s. Two jump cuts below skip the waits.

## Shot list

| Video time | Mission time | Shot | Action on screen | Voice-over (short) |
|---|---|---|---|---|
| 0:00-0:08 | - | Title card | "RUBBLE-X QNX · SIMULATED search-and-rescue digital twin" | "RUBBLE-X: a QNX 8.0 controller supervising a simulated rescue robot." |
| 0:08-0:22 | - | QEMU terminal | `uname -a`, then `pidin info` | "This is QNX 8.0 running in QEMU." |
| 0:22-0:34 | - | QEMU terminal | `/tmp/rubblex_ctrl`: point at `move-too-fast` -> `VELOCITY_OUT_OF_BOUNDS` and the `ESTOP` latch | "The controller is the safety authority. A 5 m/s command is rejected, not clamped, and E-STOP latches." |
| 0:34-0:42 | 0 s | Dashboard header | Show link chips (QNX 9000 LIVE, SIM, AGENT, OPS). Click **Deploy** | "Every service streams into one operator dashboard." |
| 0:42-0:55 | 0-12 s | 3D viewport + ranking | AI ranks B2 first. Click **Navigate -> Survivor 1**. Hexapod gait in the viewport | "The agent fuses thermal, sound and CO2 and ranks B2 first." |
| 0:55-1:05 | ~12 s | Sensor panel + AI gauges | Bars rise. Click **Scan & mark signal**: `SIGNAL MARKED ... 83%` | "Confidence is capped at 95 percent. It never claims certainty." |
| 1:05-1:20 | ~20 s | Medical panel | Banner `SIMULATED — Not a Medical Diagnosis`, vitals HR 112 / RR 24. Click **Approve URGENT YELLOW** | "Triage stays advisory until a clinician approves it." |
| 1:20-1:32 | ~30 s | AI panel + HITL modal | **Deliver first aid** is enabled (within 1.5 m). Click it, the modal shows AI reasoning, click **Approve** | "Consequential actions need a recorded human decision, within 1.5 metres." |
| 1:32-1:45 | ~40 s | QNX panel + 3D | **Navigate -> B2 void mouth**, then mode **SPHERICAL**: legs fold, shell closes, `TRANSFORMING` -> `SPHERICAL` | "For unstable debris it transforms into a sealed sphere." |
| *cut* | 45 -> 90 s | | Jump cut to the aftershock | |
| 1:45-2:00 | 90 s | Banner + map + modal | H-03 banner, red ring in B2, plan says SPHERICAL. Click **Enter unstable zone**, then **Approve** | "Aftershock. The agent advises sphere mode and asks before entering the zone." |
| *cut* | 95 -> 120 s | | Jump cut to the comms loss | |
| 2:00-2:18 | 120-132 s | Banner + sensor panel | `SAFE_STOP`, every sensor `STALE`. Click **ESTOP_RESET**: rejected `HEARTBEAT_STALE`. Link returns, click again: `RUNNING` | "Link lost. The watchdog stops the robot and data is marked stale. Recovery needs the link and an operator." |
| 2:18-2:30 | ~135 s | Header | Drive forward, then click **E-STOP**. `E-STOP LATCHED`, motion buttons blocked. **ESTOP_RESET** | "E-STOP wins over every other command, from any view." |
| 2:30-2:40 | - | Ops panel + end card | Extraction queue, timeline. End card: "SIMULATED. Not a medical device. Not a certified safety system." | "Simulated end to end, with humans in charge of every risky step." |

Optional B-roll (only if time allows, otherwise skip): **Navigate -> B3 at D-02**, approve **Clear debris D-02**, then mark Survivor 2. Thermal appears only after D-02 is cleared.

## Rules for the recording

- Keep the `SIMULATED` chips and the footer visible. Show the medical banner in full.
- Never say "detects survivors" or "diagnoses". Say "simulated signal" and "advisory triage".
- If the QNX bridge is not ready, the terminal shots stay, but the dashboard must show the twin and the voice-over must not call it QNX.
- Upload as public, under 3:00, and add the link to `docs/evidence/demo-video.md` and issue #8.
