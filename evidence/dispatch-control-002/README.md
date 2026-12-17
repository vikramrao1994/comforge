# dispatch-control-002 evidence

Raw results for [the dispatch-control-002 report](../../docs/reports/dispatch-control-002.md).
Each file says what was real and what was simulated, and the exact source revision it ran.

- `native-claude.json`: the real Claude Code client (subscription sign-in), started by the
  dispatcher after it found an owner-signed grant in an issue comment on its poll. The grant
  bound two verified inputs (a text brief and a PNG). The run used a real Git checkout and a
  durable ledger. GitHub and the lifecycle's verify and deliver were simulated.
- `native-codex.json`: the same with the real Codex CLI (ChatGPT sign-in).
- `native-claude-cancel.json`: the same as the first, with an owner-signed cancel posted while the
  real agent process ran: how long until it stopped, and whether it was still alive afterwards.
- `e2e-real.json`: the real run on the owner-authorized disposable repository: every scenario,
  then the happy path again on Claude Code and on Codex with the webhook receiver in its own
  process. Nothing on the delivery path was simulated.

Not here, because not run: OpenCode (no sign-in on the machine). See the report's
[limits](../../docs/reports/dispatch-control-002.md#what-was-not-run).
