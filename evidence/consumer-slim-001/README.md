# Evidence: compact benchmark schedule, documentation and examples (2026-11-29)

Offline and local evidence for the final pull request of the consumer-minimalism initiative.
No model was run, no live benchmark stage was authorized, and no paid call was made.

| File | What it shows |
|---|---|
| [`quickstart/`](quickstart/) | The README quickstart in clean directories that install only the published packages from npm (`@comforge/cli` 0.9.0, `@comforge/mcp` 0.7.1, `@comforge/knowledge` 0.1.0, which resolve `@comforge/core` 0.3.0, `@comforge/github` 0.7.0 and `@comforge/ledger` 0.1.0): `init`, `init --write`, `doctor`, `knowledge search` and `comforge-mcp --help`, under npm + Node.js 26.3.0 and Bun 1.4.1. Temporary paths are shown as `<tmp>`. `comforge-mcp --help` prints its usage and exits 2 by design |
| [`../benchmarks/e2e-001/dry-run.json`](../benchmarks/e2e-001/dry-run.json) | The e2e-001 offline checks at the current pins, including the compact schedule (41 planned runs), its frozen digests, the compact authorization refusals and the egress proxy |
| [`../benchmarks/e2e-001/component-measurements.current.json`](../benchmarks/e2e-001/component-measurements.current.json) | Component measurements at the benchmark pins (cli 0.9.0, mcp 0.7.1, knowledge 0.1.0); the earlier run at cli 0.8.0 / mcp 0.7.0 is kept beside it with identical derived percentages |
| [`../../docs/recipes/fixtures/`](../../docs/recipes/fixtures/) | The consumer policy and lock record of recipe 14, written by `comforge consumer readback --write` for all six packages (each passed tarball integrity, file-by-file comparison with its release tag, and provenance or its named exception) |

The update and rollback rehearsal with the published CLI is captured in
[recipe 14](../../docs/recipes/14-consumer-verify-and-update.md), section 4:
- A rollback of only `@comforge/cli` to 0.8.0 is refused (two copies), and the previous pins are
  restored and verify.
- A rollback of `@comforge/cli` and `@comforge/mcp` together succeeds and leaves the change
  uncommitted.
- After that rollback the `consumer` command no longer exists, because it first shipped in
  0.9.0.
