# QNX 8.0 QEMU Evidence

This folder holds the proof that the RUBBLE-X controller runs on QNX 8.0 in QEMU. Nothing here has been captured yet. Charan (#2) and Lidiya run the capture on a machine with the QNX SDP 8.0 licence, following `docs/qnx-qemu-setup.md`.

Do not commit QNX licences, SDK files, VM images or keys. Text logs and screenshots only.

## Checklist

| Done | File | How to capture | Owner |
|---|---|---|---|
| [ ] | `uname-a.txt` | In the guest: `uname -a > /tmp/uname-a.txt`, then `scp` it out. Must show `QNX` and `8.0` | Charan |
| [ ] | `pidin-info.txt` | In the guest: `pidin info > /tmp/pidin-info.txt` (CPU, memory, QNX version) | Charan |
| [ ] | `qnx-build.log` | On the host: `source ~/qnx800/qnxsdp-env.sh && cd qnx-controller && make QNX=1 2>&1 \| tee ../docs/evidence/qnx-build.log` | Charan |
| [ ] | `qnx-ctrl-estop.log` | In the guest: `/tmp/rubblex_ctrl \| tee /tmp/qnx-ctrl-estop.log`. The scripted run must show the `move-too-fast` command rejected with `VELOCITY_OUT_OF_BOUNDS`, the `estop` latch (`"state":"ESTOP","estopLatched":true`), and the reset | Charan / Lidiya |
| [ ] | `qnx-unit-tests.log` | In the guest: `/tmp/test_controller \| tee /tmp/qnx-unit-tests.log` | Charan |
| [ ] | `qnx-telemetry-bridge.log` | Once the 9000 bridge from #2 lands: run `npm run start:sim` on the host against the guest and save the `QNX telemetry link connected` line plus a few telemetry frames | Charan |
| [ ] | `screenshots/` | `uname -a` terminal, dashboard header showing `QNX 9000 LIVE`, E-STOP banner | Lidiya |
| [ ] | `demo-video.md` | Public link to the final video (under 3:00), recorded from `docs/DEMO_SCRIPT.md` | Lidiya |

## What each file proves

- `uname-a.txt` and `pidin-info.txt`: the target is a QNX 8.0 guest, not the host.
- `qnx-build.log`: the controller cross-compiles with `q++ -Vgcc_ntox86_64_cxx`.
- `qnx-ctrl-estop.log` and `qnx-unit-tests.log`: on QNX, out-of-bounds commands are rejected (not clamped), E-STOP latches and needs an operator reset, and the watchdog unit tests pass.
- `qnx-telemetry-bridge.log`: an external client receives live controller telemetry over `ws://<guest>:9000/telemetry`.

## Current status

Host builds and tests pass (`make test` in `qnx-controller/`, `npm test` at the root). Until these files exist, every QNX claim in the README is "built for QNX 8.0, verified on host" only. Issue #8 stays open until the files and the video link are added.
