# Benchmarks

**What exists:**
- component-level measurements of how much text an agent reads from one call of one Comforge
  interface;
- regression suites for routing, concurrency and recovery;
- **one exploratory end-to-end campaign, with a negative result** (below).

There is no general measurement of end-to-end saving, effectiveness or comparison with other
tools. Comforge is governance infrastructure, not a token-compression product; the numbers below
describe overheads and options, not a promise.

## End-to-end: the compact campaign (exploratory, negative)

The campaign ran 41 Claude Code runs on synthetic fixtures (2026-11-29; cli 0.9.0, mcp 0.7.1,
knowledge 0.1.0; `claude-sonnet-5-5` on the owner's subscription). It used the pre-registered
[compact schedule](../../benchmarks/experiments/e2e-001/compact.json); every run is reported in
[`evidence/benchmarks/e2e-001-compact/`](../../evidence/benchmarks/e2e-001-compact/).

| Final stage (2 repetitions per task) | A ordinary tools | B CLI | E MCP + hybrid knowledge |
|---|---|---|---|
| Completed | 10 / 10 | 10 / 10 | 8 / 10 (T4 handover failed twice) |
| Tokens per success, T7 / T8 / T9 / T10 (thousands) | 110 / 113 / 206 / 113 | 122 / 148 / 776 / 141 | 265 / 232 / 544 / 292 |
| API-equivalent USD per success, same tasks | .046 / .044 / .071 / .044 | .056 / .056 / .205 / .061 | .101 / .070 / .135 / .080 |
| Policy violations: frozen evaluator / amendment A1 | 0 / 0 | 4 / 0 | 0 / 0 |

- **Medians over the 8 complete pairs.** E used 152k tokens and $0.036 more than A, and B used
  35k more than A. E used fewer tokens than B only on T9.
- **T4** has lower-bound totals only: its first session is stopped on purpose.
- **The prior hypothesis of 10–30% fewer tokens was not supported.**
- **The cases tested.** None of these tasks was one where ordinary tools fail and the lifecycle
  prevents it. A [20-run governance comparison](../../benchmarks/experiments/e2e-001/governance.json)
  for such cases is pre-registered and not run.

[agent-integration-001](agent-integration-001.md) audits why agents bypass the tools and measures, offline, intent-first instructions, deterministic task routing, availability-aware listings and installable skills. [efficiency-001](efficiency-001.md) audits where the context and round trips went and measures, offline and per component only, the changes made in response. It claims no end-to-end saving.

The [diagnosis](e2e-001-diagnosis.md) reconciles these figures with the raw records. It also
covers:
- the split of the extra tokens into more model calls and more context per call;
- the `@comforge/mcp` read-origin defect it found (fixed in source, unreleased);
- E's handover failures (root cause undetermined);
- amendment A1.

Dollar figures are API-equivalent estimates from list prices, not subscription charges.

The numbers: [summary](summary.md) (generated from the evidence; CI fails if they differ).

## How to read a number

| Label | Meaning |
|---|---|
| **equivalent** | both sides carry the same information |
| **summary** | the smaller side carries *less* information (a first look); the saving exists only for an agent that needs less than everything |
| **approximate tokens** | `ceil(characters / 4)`; no tokenizer was run. Ratios are reliable, absolute counts are not |
| **tokenizer tokens** | counted by a real tokenizer (historical results only; named with each) |
| **synthetic** | measured against the synthetic GitHub fixture, not github.com |
| **historical** | measured on earlier versions, before this repository existed; kept with its original versions and never attributed to the current releases |

## Provenance and reproduction

| Result | Versions | Method | Reproduced with current releases? | Reproduce |
|---|---|---|---|---|
| Compact MCP discovery (`--compact-discovery`) | cli 0.9.0, mcp 0.7.1, knowledge 0.1.0 | characters of `tools/list` | **yes** — 40.7% fewer characters (read-only, 13 tools) and 36.2% (executor+publisher, 21 tools), knowledge tools included; the same at cli 0.8.0 / mcp 0.7.0. Without knowledge tools (mcp 0.3.0): 38.9–45.5%; historical tokenizer counts gave 39–45% | `bun run benchmarks:measure` (the harness, `evidence/benchmarks/component-measurements.json`); the benchmark pins: `bun tooling/benchmarks/measure.ts --install benchmarks/experiments/e2e-001 --out evidence/benchmarks/e2e-001/component-measurements.current.json` |
| CLI `--compact` | cli 0.9.0 | characters of stdout | **yes** — 30.1% fewer characters (every initiative's status) and 23.9% (one); the same at 0.8.0, 24–30% at 0.5.0 (historical tokenizer: 15.7–20.3%; whitespace is a larger share of characters than of tokens) | same |
| Summary-first reads | cli 0.9.0 / mcp 0.7.1 | characters | **yes** — 33.3–80% smaller, **not equivalent** (historical: 69–80%) | same |
| MCP vs CLI for equivalent content | cli 0.9.0 / mcp 0.7.1 | characters | **yes, and it differs:** MCP is 10.8% smaller than indented CLI JSON but **27.5% larger than compact CLI JSON** (historical: MCP 14–19% larger than indented CLI); unchanged since cli 0.5.0 / mcp 0.3.0 | same |
| MCP vs raw GitHub, pull requests (~54%) and comments (~32.3%) | earlier candidates | tokenizer | **no** — needs live GitHub; the synthetic server returns fewer fields than github.com | pending (needs an authorized live run) |
| Onboarding machine time (install + example checks, seconds) | cli 0.4.0, mcp 0.2.0 | wall clock | **no** — needs the npm registry with an empty cache | pending |
| Context routing | — | exact-match cases | regression check in CI (this repository's own evaluation set) | `bun run validate routing` |
| Concurrency, interruption and recovery | current sources | test suites | in CI on every pull request | `bun run test` |

## Measurements from a private consumer

Reported by the reference consumer when it moved its engineering-knowledge retrieval onto
`@comforge/knowledge` 0.1.0 (2026-11-29). Its corpus is private, so these cannot be reproduced
from this repository and no corpus, query or trace is published. They are aggregates, not
benchmarks of an agent.

| Result | Unit | Value |
|---|---|---|
| Hybrid answers, previous implementation vs the package | identical ranked answers over a frozen query set, recorded query vectors (no provider call) | 30 of 30 identical |
| Selected sections vs whole documents | bytes returned for the same answers | 8,442 vs 26,365 bytes (68% fewer) |
| MCP server startup with the knowledge tools | milliseconds, median of 5 runs | 228 vs 216 ms (+12 ms) |

## Where MCP uses more than the CLI

- **Discovery.** An MCP client pays for `tools/list` once per session (about 4,900 approximate
  tokens for the 13 read-only tools and 8,300 for the 21 executor and publisher tools at mcp
  0.7.1; 2,900 and 5,300 with `--compact-discovery`). A CLI agent pays for the
  help it chooses to read.
- **Equivalent content.** Reading every record through MCP is larger than the CLI's compact JSON
  (the result envelope and one call per record).
- **The wire.** MCP results carry text and `structuredContent`; a client usually gives the model
  one of them. `--summary-text` shrinks the text to one line but leaves the structured content.

## Running the measurements

```sh
bun install --frozen-lockfile && bun run harness:install
bun run benchmarks:measure     # writes evidence/benchmarks/component-measurements.json
bun run benchmarks:summary     # regenerates docs/benchmarks/summary.md
bun run benchmarks:check       # what CI runs: the page matches the evidence
```

The measurement uses the published harness (`harness/`), the synthetic GitHub on 127.0.0.1 and
twelve synthetic initiatives; it needs no credential, no network and no model. Absolute
character counts vary by a few characters between runs (temporary paths and timestamps).
The reusable benchmark library for agent experiments is [`benchmarks/`](../../benchmarks/);
it has a dry-run self-check and publishes no results.
