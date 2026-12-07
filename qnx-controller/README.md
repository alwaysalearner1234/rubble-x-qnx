# QNX Controller (Stage 2A)

Portable C++17 controller core for the RUBBLE-X robot. It is the safety authority: it validates every `mission_command`, supervises motion, latches E-STOP and runs the heartbeat watchdog.

| File | Purpose |
|---|---|
| `include/rubblex/controller.hpp`, `src/controller.cpp` | Controller core, JSON encoders for telemetry and acks |
| `src/main.cpp` | Scripted smoke run that prints `CMD`/`TEL` lines. Use it for QNX evidence |
| `tests/test_controller.cpp` | Unit tests (no framework) |

Shared types come from `../schemas/cpp/rubblex_schemas.hpp`.

## Behaviour

- Unsafe commands are **rejected, not clamped**: velocity above 1.0 m/s (0.5 m/s in SPHERICAL), turn rate above 1.0 rad/s, NaN/inf values, wrong `robotId`, empty `commandId`, targets outside the world bounds.
- `ESTOP` is accepted from any origin in any state. It sets velocity to 0 and latches. Every other motion command is refused with `ESTOP_LATCHED` until an `ESTOP_RESET` from an `OPERATOR` origin with a live heartbeat.
- No heartbeat for 2000 ms while running forces `SAFE_STOP` with fault `COMMS_LOSS`. Recovery needs the heartbeat back and an operator `ESTOP_RESET`. Velocity stays 0 until motion is commanded again.
- `CLEAR_DEBRIS`, `DELIVER_FIRST_AID` and `ENTER_UNSTABLE_ZONE` need an approval registered through `onApproval()` that is `APPROVED`, bound to that `commandId` and kind, and unused. Approvals are single-use and a rejected decision can't be changed later.
- The robot cannot leave the world bounds. It stops instead.
- Switching to or from SPHERICAL enters `TRANSFORMING` (25 %/s) and refuses motion until it finishes.

## Build and test

Host (any C++17 compiler):

```bash
make test
```

QNX 8.0 cross-build (see `docs/qnx-qemu-setup.md`):

```bash
source ~/qnx800/qnxsdp-env.sh
make QNX=1
```

## Not done yet

- The WebSocket/JSON bridge on port 9000 and the JSON parser for incoming `mission_command`.
- The QNX native IPC layer (`MsgSend`/`MsgReceive` on `rubblex/ctrl`).
- Verification on a real QNX 8.0 image. The code has been built and tested on a host compiler only.
