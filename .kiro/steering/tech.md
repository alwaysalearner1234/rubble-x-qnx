# Tech

- Controller: C++17 on QNX 8.0 (`q++ -Vgcc_ntox86_64_cxx`), runs in QEMU. Host builds are for unit tests only.
- Agent and tooling: TypeScript on Node 22+. Run `.ts` directly with `node --experimental-strip-types` or Node 24.
- Messages: JSON over WebSocket/REST, validated against `schemas/*.schema.json` with Ajv (draft 2020-12).
- Check before pushing: `npm run validate:schemas`.
- Never commit QNX licences, SDK files, VM images or secrets.
