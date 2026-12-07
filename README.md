# rubble-x-qnx

RUBBLE-X: QNX 8.0 real-time search-and-rescue digital twin. A native QNX 8.0 controller in QEMU supervises a simulated hexapod-to-sphere rescue robot in a collapsed-building scenario, with an AI agent, human-in-the-loop approvals, medical triage, rescue operations and an operator dashboard.

All telemetry, sensor values and vitals are SIMULATED. This is not a certified safety system or medical device.

## Docs

- [Architecture](docs/architecture.md)
- [API contracts](docs/api-contracts.md) and [schemas](schemas/)
- [Demo scenario](docs/demo-scenario.md)
- [QNX 8.0 + QEMU setup](docs/qnx-qemu-setup.md) (untested)

## Check schemas

```bash
npm install
npm run validate:schemas
```

Stage-by-stage work is tracked in the GitHub Issues. Reference prototype: [rubble-x](https://github.com/alwaysalearner1234/rubble-x).
