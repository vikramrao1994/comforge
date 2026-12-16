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
- `e2e-r6.json`: revision 6, the eleven scenarios again on the final dispatcher (candidate
  `cd3a2c7`), with the first process's remote state read from GitHub before any restart, owner
  commands counted after the initial grant, writes attempted against writes that succeeded, the
  handoff's requirements read at the delivered head, and a whole job run inside a locked-down
  container with a scripted stand-in agent (`container`).
- `remote.json`: revision 6, the remote path run for real: the e2e run's ledgers delivered by the
  CLI to a receiver on Node, read by a remote MCP server over Streamable HTTP with bearer tokens
  per tenant, and queried by Claude Code; tenancy, replay, a revoked token and a stale heartbeat.
- `benchmark-events.json`: revision 6, events off, healthy, offline and recovering on a matched
  50-job workload of the test rig (real wall time; the dispatcher's own cost, not an agent's).
- `consumer-r6.json`: revision 6, the round (dispatch 0.1.0, cli 0.22.0, mcp 0.18.0) installed from
  packed tarballs into a clean npm project, the remote path run from it, and its types checked.
