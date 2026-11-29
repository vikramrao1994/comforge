# Benchmark methodology

How Comforge's end-to-end claims will be measured, before any is made. The protocol of record
is [`benchmarks/experiments/e2e-001/protocol.json`](../../benchmarks/experiments/e2e-001/protocol.json).
This page explains it. **No end-to-end result exists yet.**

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
- **Cache strata.** Cold and warm runs are labelled.
- **Isolation.** A fresh home, remote and synthetic GitHub per run.
- **Allowlisted environment.** The child process gets an allowlisted environment.
- **Separate seeds.** Pilot and confirmatory seeds are disjoint.
- **Frozen protocol.** Nothing is tuned after confirmatory runs start.

## Metrics

The primary metric is cost per successful task, with failed, timed-out and refused runs
included in the cost.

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

The unit is the paired (repository, task, repetition). The analysis reports:
- differences and ratios per contrast;
- 95% percentile-bootstrap intervals over 10,000 seeded resamples;
- medians and interquartile ranges per cell.

There are no p-values. A cell with fewer than five repetitions is labelled exploratory. No cost
or token saving is claimed for a contrast whose success rate is lower, unless the two are
reported together.

## Gates

| Gate | State |
|---|---|
| Offline pilot (harness, arms, host, collectors, budget refusals; no model) | passed: [`dry-run.json`](../../evidence/benchmarks/e2e-001/dry-run.json) |
| Cost plan per model (cap at token ceilings; planning figure from a stated assumption) | written: [`evidence/benchmarks/e2e-001/`](../../evidence/benchmarks/e2e-001/) |
| Paid pilot (20 runs: 5 arms × T1, T6, T7, T9 on one repository) | needs an owner-signed approval and budget |
| Confirmatory matrix (500 runs) | needs a frozen protocol and a separate approval |

Component measurements of single calls are a different thing. They are listed in
[README.md](README.md) and are not end-to-end evidence.
