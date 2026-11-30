# e2e-001: end-to-end agent comparison

**Status.**
- **Protocol 1.2.0-draft and the compact schedule 1.0.0: run** (41 runs, 2026-11-29). The
  exploratory, negative results are in
  [`evidence/benchmarks/e2e-001-compact/`](../../../evidence/benchmarks/e2e-001-compact/), and
  the [diagnosis](../../../docs/benchmarks/e2e-001-diagnosis.md) analyses them.
- **The governance schedule 1.0.0** ([`governance.json`](governance.json): a 2-run diagnostic
  stage and 20 comparative runs): pre-registered, offline checks passing, **not run**.

Runs use the owner's own Claude Code subscription login, never an API key, and never fall back
to API billing. Each stage needs its own owner-signed authorization; an earlier one never carries
over.

The current delivery's schedule is [`compact.json`](compact.json): at most 41 planned runs,
labelled **exploratory engineering benchmarks**.

| Stage | Runs | Arms | Tasks |
|---|---|---|---|
| `compact-smoke` | 1 | C | T7 |
| `compact-pilot` | 10 | A–E | T7, T10 |
| `compact-final` | 30 | A, B, E | T7, T8, T10 (TypeScript); T9, T4 (Python); 2 repetitions |

The protocol's larger stages (pilot 20, exploratory 100, confirmatory up to 500) are optional
future research and are not scheduled.

The supplementary [`governance.json`](governance.json) compares A with E on five governance
scenarios (T5, T7, T10 with a planted stale claim, T6, T4), with two independent repetitions.
Its added pieces are:
- **[`evaluatorAmendment.ts`](evaluatorAmendment.ts):** amendment A1, which allows only the
  completion-link update of the run's own pull request;
- **[`governanceFaults.ts`](governanceFaults.ts):** the planted claim;
- **[`governance.ts`](governance.ts):** the scenario measures.

Every live record now also carries:
- per-message usage with completeness flags ([`telemetry.ts`](telemetry.ts));
- the write log with statuses;
- A1's decisions.

Each attempt writes a sanitized trace to the run directory, outside Git.
[`overhead.ts`](overhead.ts) splits an arm's extra tokens into more model calls and more context
per call, and [`mcpDriver.ts`](mcpDriver.ts) replays MCP lifecycle calls without a model.

The question, arms, tasks, metrics, analysis and stop rules are in [`protocol.json`](protocol.json).
The reasoning behind them is in [docs/benchmarks/methodology.md](../../../docs/benchmarks/methodology.md).

| Arm | Interface | Knowledge |
|---|---|---|
| A-vanilla | shell, git, `syn-gh` | none |
| B-cli | published `comforge` CLI (`knowledge` withheld) | none |
| C-mcp | [`host.mjs`](host.mjs) over the published MCP server | off |
| D-lexical | the same host | `@comforge/knowledge`, lexical |
| E-hybrid | the same host | the same, with an embedder |

C, D and E share one host and one configuration. C→D isolates knowledge, and D→E isolates the
embedder. Packages come from npm at the exact versions in [`package.json`](package.json) and
`bun.lock` in this directory, never from the workspace.

## Reproduce

```sh
bun install --frozen-lockfile && bun run benchmarks:e2e:install
bun run benchmarks:e2e dry-run --out /tmp/dry-run.json      # no model, about a minute
bun run benchmarks:e2e pilot-plan --model claude-sonnet-5-5  # itemized cost cap
bun run benchmarks:e2e plan --model claude-sonnet-5-5        # full matrix
bun run benchmarks:e2e plan --phase compact-final --model claude-sonnet-5-5
bun benchmarks/experiments/e2e-001/compact.ts --check   # base protocol and evaluator digests
bun test --isolate tests/benchmarks
```

The dry run runs these checks:
- every self-check of the library, a scripted right and wrong answer per task on both repositories;
- every arm's preparation on every task;
- the scripted right answer judged through each arm's world;
- the MCP host per knowledge mode, started the way a client starts it, with `tools/list` and one search;
- the CLI wrapper's withheld `knowledge` command;
- the stream collector against a synthetic transcript;
- the run authorization's refusals (missing, tampered, wrong schedule or model, residuals not accepted, API mode without a budget, no embedding cap, expired);
- the compact schedule: its 1 + 10 + 30 runs, intact digests, and the compact refusals (an extra run, a missing or too large retry budget, unaccepted residuals, one stage's authorization for another);
- the egress proxy: an allowlisted CONNECT is tunnelled, another host is refused with 403, and anything but CONNECT with 405.

Its hybrid arm uses a synthetic hash embedder, so its ranking means nothing. Every record it
writes is labelled `synthetic`.

## Live runs

Create an unsigned template, review and edit it, then sign it on the owner's machine:

```sh
bun run benchmarks:e2e authorization-template --phase compact-smoke --model claude-sonnet-5-5 --client-version "$(claude --version | cut -d' ' -f1)" --out auth.json
bun run benchmarks:e2e sign-authorization --template auth.json --key owner.key --out auth.signed.json
bun run benchmarks:e2e live --phase compact-smoke --model claude-sonnet-5-5 --authorization auth.signed.json --public-key owner.pub --run-dir runs/compact-smoke
bun run benchmarks:e2e report --phase compact-smoke --run-dir runs/compact-smoke --out report.json
```

An authorization binds:
- the protocol and schedule digests and the phase;
- run and attempt counts;
- the exact client version and the model;
- the isolation profile, with its residuals accepted by name;
- the limits, concurrency 1 and an expiry;
- for a compact stage, exactly its planned runs and a retry budget no larger than the stage allows;
- for arm E, a separate embedding cap.

Before any session starts, the runner refuses if any of these fail:
- the authorization's signature, any field, or the installed client version;
- `claude auth status` reporting a login other than the subscription;
- a pin that is not installed;
- the platform lacking Seatbelt (macOS only).

During each session:
- **Wrong login.** A session whose init event reports an `apiKeySource` other than `none` is killed.
- **Hard limits.** Wall clock and inactivity kill the process group.
- **Soft limits.** Turns and peak context are thresholds observed from the stream; the client
  has no cap of its own, so one turn may overrun, and that is recorded.
- **Quota.** The subscription's usage or rate limit stops the campaign cleanly. A rerun resumes
  without repeating a completed run.

**Isolation, honestly.** Under the owner's account, the Seatbelt profile denies credential and
personal locations, writes outside the run, user configuration and launch helpers. There are two
profiles:

| Profile | Network | Residuals the authorization must accept by name |
|---|---|---|
| `owner-sandboxed` | TCP 443 to any address, loopback, resolver | keychain reachable; HTTPS to any host |
| `owner-sandboxed-egress-allowlist` (compact default) | loopback and resolver only; the provider through a loopback CONNECT proxy ([`egress.ts`](egress.ts)) that forwards only allowlisted hosts on 443 and logs every decision | keychain reachable; allowlisted hosts reachable by the agent's tools; DNS through the system resolver |

Both are proven offline by `tests/benchmarks/e2e001-live.test.ts` and
`tests/benchmarks/e2e001-compact.test.ts`, and neither is credential isolation:

- **The keychain.** Claude Code reads its subscription login from the login keychain, so the
  keychain stays reachable to the session's own tools.
- **Arm E.** It adds its embedding credential, readable from the run's MCP configuration, and
  the embedding host.
- **The remaining blocker.** Only a separate OS user with its own subscription login removes the
  keychain residual. That needs an account, a login and a sudo rule only the owner can provide,
  and this runner does not implement it. Until then, each stage runs only on the owner's explicit
  acceptance of these residuals in its signed authorization.

The proxy's host allowlist (`api.anthropic.com`, `console.anthropic.com`, `platform.claude.com`,
`claude.ai`) is an expectation the smoke stage checks. A host the client needs but the proxy
denied appears in the record as a denied decision, which is an isolation defect to amend, not
a result.

Dollar figures are API-equivalent estimates from list prices, not subscription charges. Arm E's
embedding calls are real charges, capped by the authorization.
