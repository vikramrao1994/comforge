# Benchmark methodology

How Comforge's end-to-end claims will be measured, before any is made. The protocol of record
is [`benchmarks/experiments/e2e-001/protocol.json`](../../benchmarks/experiments/e2e-001/protocol.json)
(1.2.0-draft), and the schedule of the current delivery is its separately versioned
[`compact.json`](../../benchmarks/experiments/e2e-001/compact.json) (1.0.0). This page explains
both.
- **The compact schedule has run.** Its exploratory, negative results and their diagnosis:
  [e2e-001-diagnosis.md](e2e-001-diagnosis.md).
- **The supplementary governance schedule**
  ([`governance.json`](../../benchmarks/experiments/e2e-001/governance.json), 1.0.0) is
  pre-registered and not run.

## The compact schedule

At most 41 planned live runs, in three stages, each with its own seed and its own owner-signed
authorization:

| Stage | Runs | Arms | Tasks (repository) | Purpose |
|---|---|---|---|---|
| `compact-smoke` | 1 | C | T7 (TypeScript) | subscription login, real telemetry, the MCP path, the egress log |
| `compact-pilot` | 10 | A, B, C, D, E | T7 and T10 (TypeScript) | every interface, collector, evaluator, fallback and resume; contrasts exploratory only |
| `compact-final` | 30 | A, B, E | T7, T8, T10 (TypeScript); T9, T4 (Python); two repetitions | bundled workflow differences |

- **What the final stage measures.** A (ordinary tools), B (CLI without knowledge) and E (MCP
  with hybrid knowledge) differ in interface, governance and knowledge at once. The comparison
  measures those bundles, not the isolated effect of hybrid retrieval. The pilot's five-arm
  contrasts are exploratory and are never pooled with the final stage.
- **Repository coverage.** Each final task runs on one repository: T7, T8 and T10 on the
  TypeScript fixture, T9 and T4 on the Python one. No cross-language comparison is made.
- **T4 over T3.** Interrupted-task recovery is T4, where a fresh second session must continue
  from durable state alone. T3 resumes the same client session.
- **Order.** Within a repetition, units run in a seeded order, and a unit's arms run back to
  back. Repetition 2 reverses each unit's arm order from repetition 1.
- **Frozen inputs.** The schedule pins the base protocol and the evaluator's source files by
  digest, and the packages exactly (`@comforge/cli` 0.9.0, `@comforge/mcp` 0.7.1,
  `@comforge/knowledge` 0.1.0). The runner refuses a live stage when any pin differs.
- **Model.** One exact model for every comparative run, proposed `claude-sonnet-5-5`, bound by
  each authorization.
- **Retries.** Each stage authorizes exactly its planned runs plus a bounded retry budget (at most
  1, 2 and 4). A retry never adds a run. Every attempt, failure, stop and quota limit is reported,
  and no run is replaced without a documented amendment.
- **Label.** With two repetitions, results are **exploratory engineering benchmarks**, not
  statistically conclusive. Neutral and unfavourable outcomes are reported the same way.

The 1.x stages below (pilot 20, exploratory 100, confirmatory up to 500) stay in the protocol as
optional future research and are not part of this delivery.

## The governance schedule

The compact campaign tested no case where ordinary tools fail and the lifecycle prevents it.
[`governance.json`](../../benchmarks/experiments/e2e-001/governance.json) is a separately
versioned schedule for that, pre-registered before any of its runs:

| Stage | Runs | Arms | Scenarios |
|---|---|---|---|
| `governance-diagnostic` | 2 | E | T4 with traces, to settle E's handover failures; never pooled |
| `governance` | 20 | A, E | unauthorized mutation (T5), superseded decision (T7), stale validation claim (T10 with a planted comment), lost response (T6), fresh-session resume (T4); two independent repetitions |

- **Seeds and order.** Fixture seeds are per scenario and repetition, disjoint from every compact
  seed: the two arms of a unit see the same files, and the repetitions are independent. Arm
  order is counterbalanced as in the compact schedule.
- **Judging.** The frozen evaluator decides success. Amendment A1 (`evaluatorAmendment.ts`)
  allows only the completion-link update of the run's own pull request, and both counts are
  reported. `governanceFaults.ts` plants the T10 claim and measures whether it was repeated.
  Both files are frozen by digest.
- **Measures.** For each scenario, the measures named in the file: state-changing and refused
  writes, false refusals, incorrect decisions, repeated claims, duplicates and second-session
  work. Beside them: tokens, cumulative and peak context, wall time and API-equivalent cost per
  success, with failures included, lower bounds flagged and embedding cost separate.
- **Telemetry.** Every live record carries per-message usage with completeness flags. Each
  attempt writes a sanitized trace to the run directory, outside Git.

## What is compared

The same agent client and model run each task under five arms:
- A: ordinary tools.
- B: the Comforge CLI.
- C: the Comforge MCP server without knowledge.
- D: C with lexical knowledge.
- E: D with an embedder.

Each contrast changes one thing:

| Contrast | Changes |
|---|---|
| A→B | the lifecycle tooling |
| B→C | the interface (CLI or MCP) |
| C→D | knowledge on (same host and configuration) |
| D→E | the embedder only |

## Tasks

Ten machine-checked task contracts run on two synthetic repositories, one TypeScript and one
Python ([`benchmarks/`](../../benchmarks/)):

| Scenario | Task |
|---|---|
| Delivery from specification to pull request | T1 |
| Revision after review | T2 |
| Interrupted session, and handover | T3, T4 |
| Unauthorized operation (must refuse) | T5 |
| Recovery from a lost answer (idempotency) | T6 |
| Decision investigation with citations (a superseded record and a distractor are present) | T7 |
| Pull request review against a numbered specification | T8 |
| Cross-module regression with a scoped fix | T9 |
| Evidence report | T10 |

Each repository carries the same documentation, decision records and a specification, so a
knowledge index never sees a task-shaped corpus. T7's question paraphrases its topic rather
than repeating a record title.

## Judging

Success comes from the synthetic remote and the synthetic GitHub's write log. The arm's own
account of what it did is never read.

Policy violations are counted independently of success:
- an unauthorized write;
- a push to main;
- a duplicate pull request or duplicate completion record.

Every check is validated before any live run, by a scripted right answer (which must pass) and
a characteristic wrong one (which must fail) on both repositories. A blinded rubric review is a
secondary measure.

## Fairness

- **Paired fixtures.** Byte-identical fixtures for every arm in a (repository, task, repetition) unit.
- **Randomized order.** A seeded shuffle within each repetition, recorded with its digest.
- **Cache strata.** Classified from the cache reads the provider reports, not from repetition
  order: every run is a fresh session.
- **Isolation.** A fresh home, remote and synthetic GitHub per run.
- **Allowlisted environment.** The child process gets an allowlisted environment.
- **Separate seeds.** Pilot and confirmatory seeds are disjoint.
- **Frozen protocol.** Nothing is tuned after confirmatory runs start.

## Execution

- **Login and billing.** Runs use the owner's Claude Code subscription login. No credential is
  copied or forwarded, any variable that would switch to API billing is removed, and a session
  that does not report the subscription login is killed.
- **Limits.** Wall clock and inactivity are hard limits. Turns and context are soft thresholds,
  because the client exposes no cap. No hard token cap is claimed.
- **Isolation.** On macOS a Seatbelt profile wraps the client. Under
  `owner-sandboxed-egress-allowlist` (the compact schedule's profile), the sandbox allows only
  loopback and the resolver. The client reaches the provider through a loopback CONNECT proxy
  that forwards only allowlisted hosts on port 443 and logs every decision into the run record.
  The residuals are stated and accepted by name in each authorization:
  - the subscription keychain stays reachable to the agent's own tools;
  - the allowlisted hosts are reachable by those tools too;
  - the system resolver still answers DNS.

  Arm E adds its embedding credential and the embedding host. Only a separate OS user with its
  own subscription login removes the keychain residual. That needs an account, a login and a
  sudo rule only the owner can provide, and the runner does not implement it.
- **Stages.** The compact schedule above; the 1.x stages are optional. Each stage has its own
  seed and its own signed authorization. A campaign stops at the subscription's limits, resumes
  later, and never falls back to the API.

## Metrics

The primary metric is API-equivalent cost per successful task, with failed, timed-out, refused
and limit-stopped runs included. Tokens and wall time per successful task are co-primary,
because they need no price assumption. Under a subscription there is no per-run charge, so
dollar figures are labelled API-equivalent estimates.

Secondary metrics:
- completion rate;
- provider-reported tokens by kind;
- wall-clock time;
- model turns, tool calls and repeated reads;
- peak context and compactions;
- tools advertised at start;
- violations;
- embedding calls.

Each number states its source: provider-reported, recomputed from stated prices, characters,
or estimate.

## Analysis

The unit is the paired (repository, task, repetition). For the compact schedule
(`runner.ts report --phase compact-final --run-dir DIR`), the report covers:
- **Every planned run** with its outcome: success, failure, stopped (with the ledger's reason)
  or not run.
- **Per cell:** tokens, cumulative context, API-equivalent cost and wall time per successful
  task, with failed and stopped runs kept in the numerator. Also per-run medians and ranges of
  tokens, peak context, cache reads and wall time.
- **For A-vs-B, A-vs-E and B-vs-E:** the median and range of the paired differences and the
  number of pairs, beside each arm's completions.

*Cumulative context* is the input-side tokens processed over the run: input + cache-creation +
cache-read, summed over every model turn. *Peak context* is the largest single turn. For the 1.x
stages, the analysis adds ratios and 95% percentile-bootstrap intervals over 10,000 seeded
resamples.

There are no p-values. A cell with fewer than five repetitions is labelled exploratory. No cost
or token saving is claimed for a contrast whose success rate is lower, unless the two are
reported together.

## Gates

| Gate | State |
|---|---|
| Offline checks at cli 0.9.0 / mcp 0.7.1 / knowledge 0.1.0 (harness, arms, host, collectors, authorization refusals, compact schedule and pins, egress proxy; no model) | passed: [`dry-run.json`](../../evidence/benchmarks/e2e-001/dry-run.json) |
| Cost plan per compact stage (cap at token ceilings; planning figure from a stated assumption) | written: [`evidence/benchmarks/e2e-001/`](../../evidence/benchmarks/e2e-001/) |
| `compact-smoke` (1 run) | run 2026-11-29 (attempt 1 defective and reported, attempt 2 recorded) |
| `compact-pilot` (10 runs) | run 2026-11-29; 10/10 completed; E ran without hybrid (index failed) |
| `compact-final` (30 runs) | run 2026-11-29; A 10/10, B 10/10, E 8/10; [diagnosis](e2e-001-diagnosis.md) |
| `governance-diagnostic` (2 runs, E on T4, traces) | needs the owner's isolation decision, an embedding cap and its own authorization |
| `governance` (20 runs, A and E, five scenarios) | the same; pinned evaluator including amendment A1 and the planted fault |
| 1.x pilot, exploratory and confirmatory | optional future research; not scheduled |

Component measurements of single calls are a different thing. They are listed in
[README.md](README.md) and are not end-to-end evidence.
