# e2e-001: end-to-end agent comparison

**Status: pre-registered draft, offline pilot passed, no model has been run.** Nothing in this
directory or in [`evidence/benchmarks/e2e-001/`](../../../evidence/benchmarks/e2e-001/) is an
end-to-end result. Paid runs require a signed owner approval with a budget, and none has been
given.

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
- the budget gate's refusals.

Its hybrid arm uses a synthetic hash embedder, so its ranking means nothing. Every record it
writes is labelled `synthetic`.

## Live runs (not authorized)

```sh
bun run benchmarks:e2e live --phase pilot --model MODEL --client-version X.Y.Z \
  --approval approval.json --public-key owner.pub --run-dir runs/pilot --embedding-key-var VAR
```

It refuses before starting any client in these cases:
- the approval is missing, tampered with or expired;
- the planned runs at their ceilings exceed the budget;
- the model or client differs from the approval;
- a pin is not installed;
- the hybrid arm has no embedding credential.

Each run reserves its ceiling before it starts and books its cost afterwards, so a run over its
ceiling halts the campaign. Results are written per run, and the runner resumes from them.
