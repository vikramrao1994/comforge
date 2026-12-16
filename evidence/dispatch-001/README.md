# dispatch-001 evidence

Raw results for [the dispatch-001 report](../../docs/reports/dispatch-001.md):

- `benchmark.json`: the matched fixture benchmark (method in the report).
- `smoke.json`: isolated runs of the real Claude Code, Codex and OpenCode clients.
- `recovery.json`: the recovery simulation (revision 2): 26 fault scenarios on the package's test
  world, each played with recovery off, with an owner running `recover` and `retry` at once, and
  with recovery on. Simulated time; not a measurement of real agents.
- `handoff.json`: one real handoff between clients (revision 2): the real Claude Code, then the
  real Codex CLI, on a local fixture. The usage limit between them was injected.
- `e2e.json`: the end-to-end run on a real, disposable, private GitHub repository (revision 3):
  the candidate CLI, real Claude Code (Sonnet) and Codex, real pushes, pull requests and
  read-backs, eleven scenarios with faults injected at the CLI's own boundaries, a signed webhook
  receiver, and a summary of the earlier runs whose failures led to fixes.
- `container.json`: the `watch` isolation gate in a real Linux container (revision 3).
- `consumer.json`: the release round installed from packed tarballs into a clean npm project
  (revision 5); nothing published.
