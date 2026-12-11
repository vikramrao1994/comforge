# Evidence: tdd-003 (issue #134)

Raw artifacts of the report [`docs/reports/tdd-003.md`](../../docs/reports/tdd-003.md):

- [`consumer-smoke.ts`](consumer-smoke.ts) and [`consumer-smoke.json`](consumer-smoke.json): the
  packed candidates of cli 0.21.0 and mcp 0.15.0 (kept from `bun run release:rehearse --package
  @comforge/cli --package @comforge/mcp --keep`) installed into an empty directory. It checks
  `tdd recommend` through the binary, the services and the MCP input contract, then runs one real
  RED/GREEN cycle on a test title that contains a comma, named with `--expect-test`. A fixture: a
  local bare remote stands in for GitHub. `bun evidence/tdd-003/consumer-smoke.ts --tarballs DIR
  --out FILE`.
