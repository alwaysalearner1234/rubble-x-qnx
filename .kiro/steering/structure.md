# Structure

```
schemas/        JSON Schema, TS types (ts/), C++ headers (cpp/), examples/
docs/           architecture, API contracts, demo scenario, QNX setup, evidence/
scripts/        repo tooling
qnx-controller/ native C++ controller (Stage 2A)
ai-agent/       AI rescue agent service (Stage 3)
```

- One branch per stage: `stage-N-<name>`. Open a PR into `main`. Keep commits scoped to your stage.
- Change a schema only with a matching update to the TS types, C++ header and examples, and `npm run validate:schemas` passing.
- Reference prototype: `alwaysalearner1234/rubble-x` (`src/types/rubblex.ts`, `src/simulation/safety.ts`, `src/sensors/`).
