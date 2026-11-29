# e2e-001: end-to-end agent comparison

**Status: pre-registered draft (1.1.0), offline pilot passed, no model has been run.** Nothing
in this directory or in [`evidence/benchmarks/e2e-001/`](../../../evidence/benchmarks/e2e-001/) is
an end-to-end result.

Runs use the owner's own Claude Code subscription login, never an API key, and never fall back
to API billing. Each stage needs its own owner-signed authorization, and none has been given:

| Stage | Runs |
|---|---|
| smoke | 1 |
| pilot | 20 |
| exploratory | 100 |
| confirmatory | up to 500 |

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
bun test --isolate tests/benchmarks
```

The dry run runs these checks:
- every self-check of the library, a scripted right and wrong answer per task on both repositories;
- every arm's preparation on every task;
- the scripted right answer judged through each arm's world;
- the MCP host per knowledge mode, started the way a client starts it, with `tools/list` and one search;
- the CLI wrapper's withheld `knowledge` command;
- the stream collector against a synthetic transcript;
- the run authorization's refusals (missing, tampered, wrong schedule or model, residuals not accepted, API mode without a budget, no embedding cap, expired).

Its hybrid arm uses a synthetic hash embedder, so its ranking means nothing. Every record it
writes is labelled `synthetic`.

## Live runs (not authorized)

Create an unsigned template, review and edit it, then sign it on the owner's machine:

```sh
bun run benchmarks:e2e authorization-template --phase smoke --model claude-sonnet-5-5 --client-version "$(claude --version | cut -d' ' -f1)" --out auth.json
bun run benchmarks:e2e sign-authorization --template auth.json --key owner.key --out auth.signed.json
bun run benchmarks:e2e live --phase smoke --model claude-sonnet-5-5 --authorization auth.signed.json --public-key owner.pub --run-dir runs/smoke
```

An authorization binds:
- the protocol and schedule digests and the phase;
- run and attempt counts;
- the exact client version and the model;
- the isolation profile, with its residuals accepted by name;
- the limits, concurrency 1 and an expiry;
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

**Isolation, honestly.** Under the owner's account (`owner-sandboxed`), the Seatbelt profile
denies credential and personal locations, writes outside the run, user configuration, launch
helpers and non-443 egress. These boundaries are proven offline by `tests/benchmarks/e2e001-live.test.ts`.

It cannot keep the subscription login keychain away from the session's own tools, because Claude
Code reads its login through it. HTTPS also reaches any host. Both are residuals the
authorization must accept by name. Arm E adds its embedding credential, which can be read from
the run's MCP configuration. Only a separate OS user removes the keychain residual, and this
runner does not implement one.

Dollar figures are API-equivalent estimates from list prices, not subscription charges. Arm E's
embedding calls are real charges, capped by the authorization.
