# dispatch-001 evidence

Raw results for [the dispatch-001 report](../../docs/reports/dispatch-001.md):

- `benchmark.json`: the matched fixture benchmark (method in the report).
- `smoke.json`: isolated runs of the real Claude Code, Codex and OpenCode clients.
- `recovery.json`: the recovery simulation (revision 2): 26 fault scenarios on the package's test
  world, each played with recovery off, with an owner running `recover` and `retry` at once, and
  with recovery on. Simulated time; not a measurement of real agents.
- `handoff.json`: one real handoff between clients (revision 2): the real Claude Code, then the
  real Codex CLI, on a local fixture. The usage limit between them was injected.
