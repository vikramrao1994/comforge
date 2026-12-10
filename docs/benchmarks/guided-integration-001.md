# guided-integration-001: Claude Code on a real repository, with and without Comforge

**Status: exploratory.** 18 accepted Claude Code sessions: six tasks, three configurations, **one
repetition per cell**. There are no p-values and no claim of statistical significance. The
results apply to this repository, this client, this model and these tasks. A half-point
difference on a single task is within the noise between assessors. The tables below are
generated from [`results.json`](../../evidence/benchmarks/guided-integration-001/results.json)
by [`tooling/benchmarks/guided.ts`](../../tooling/benchmarks/guided.ts). CI fails if a number here,
or a headline number in the README, differs from that evidence.

## What was compared

| Configuration | What the session had |
|---|---|
| **A vanilla** | the repository and Claude Code's own tools (read, search, shell, Git); no Comforge |
| **B passive** | A plus the Comforge MCP server: read-only, offline, lexical knowledge search; no skills, no guidance |
| **C guided** | B plus three Comforge skills (history, handover, task routing) and a short guidance file |

No session was told to use Comforge. Every configuration had the same client tools (`ToolSearch`,
`Skill`), instructions and answer format. C differs from B only in the skills and the guidance.
This measures the **bundle**: it cannot separate the effect of the skills from the effect of the
guidance, and it does not isolate the router or the server instructions.

**Setup.**
- Client and model: Claude Code 2.1.276 and `claude-sonnet-5-5`, on a subscription login (no API
  key, no additional API billing).
- Packages: `@comforge/cli` 0.11.0, `@comforge/mcp` 0.9.0 and `@comforge/knowledge` 0.1.0, read
  back from npm with provenance before the campaign.
- Retrieval: **lexical only**, with zero embedding calls. Hybrid retrieval was not part of this
  campaign.
- Isolation: a Seatbelt sandbox whose only network egress was the model host.

| Task | Category | What it asks |
|---|---|---|
| G1 | history | how a feature's design evolved across many reports, and which approaches were rejected |
| G2 | history | why a technology evaluation reached its decision, as of a fixed commit |
| G3 | code-navigation control | trace an upload through the code to every stored file; Comforge use is **not** expected |
| G4 | review | review a merged change against its published specification, at its own head |
| G5 | security investigation | map an owner-only authentication and authorization boundary and its controls |
| G6 | handover | resume a multi-phase initiative: what is done, pending, superseded and next |

The source is a private application repository (the reference consumer), frozen at one commit.
Its knowledge index held 1,275 committed documents (26,547 sections) for the tasks that ran at
that commit. Its questions, answer keys, answers and
traces stay private. This page publishes only per-run numbers and the method.

## Results

<!-- guided:begin -->
### Per configuration (sums over the six tasks)

|  | A vanilla | B passive | C guided |
| --- | --- | --- | --- |
| Completed | 6 / 6 | 6 / 6 | 6 / 6 |
| Mean blind quality (1–5) | 3.83 | 4.00 | **4.25** |
| Input-equivalent tokens | 11,563,402 | 10,560,629 | 7,462,775 |
| Output tokens | 109,233 | 102,312 | 95,747 |
| Cache-neutral cost (hypothetical) | $24.22 | $22.14 | $15.88 |
| Elapsed, harness wall clock (min) | 17.6 | 15.7 | 12.8 |
| Client's cache-adjusted estimate (order-confounded) | $5.15 | $4.65 | $3.69 |
| Citations correct / checked | 91 / 93 | 94 / 96 | 93 / 96 |
| Superseded claims repeated as current (assessor notes) | 8 | 3 | 1 |
| Comforge tool calls / skill invocations | 0 / 0 | 6 / 0 | 5 / 2 |

### Change against vanilla (computed from unrounded totals)

| Measure | B passive | C guided |
| --- | --- | --- |
| Input-equivalent tokens | −8.7% | **−35.5%** |
| Cache-neutral cost | −8.6% | **−34.4%** |
| Elapsed, harness wall clock | −11.1% | **−27.6%** |
| Elapsed, client-reported duration | −11.3% | −27.9% |
| Output tokens | −6.3% | −12.3% |

### Per task

| Task | Category | Quality A / B / C | Input-equivalent A / B / C | Cost A / B / C | Comforge calls A / B / C |
| --- | --- | --- | --- | --- | --- |
| G1 | history | 3.0 / 3.0 / **4.5** | 3,329k / 3,979k / 2,871k | $6.88 / $8.16 / $5.98 | 0 / 1 / 1 |
| G2 | history | 4.0 / **4.5** / 4.0 | 516k / 376k / 433k | $1.13 / $0.84 / $0.95 | 0 / 1 / 1 |
| G3 | code-navigation control | **5.0** / 4.0 / **5.0** | 1,417k / 583k / 1,224k | $3.06 / $1.32 / $2.63 | 0 / 0 / 0 |
| G4 | review | **4.0** / **4.0** / **4.0** | 1,440k / 1,234k / 908k | $3.04 / $2.63 / $1.95 | 0 / 1 / 0 |
| G5 | security investigation | **5.0** / 4.0 / 4.0 | 2,218k / 1,431k / 1,065k | $4.64 / $3.03 / $2.28 | 0 / 0 / 1 |
| G6 | handover | 2.0 / **4.5** / 4.0 | 2,644k / 2,957k / 961k | $5.47 / $6.16 / $2.10 | 0 / 3 / 2 |

```mermaid
xychart-beta
  accTitle: Input-equivalent tokens per task, by configuration
  accDescr: Thousands of input-equivalent tokens for vanilla (A), passive (B) and guided (C). G1: A 3329, B 3979, C 2871. G2: A 516, B 376, C 433. G3: A 1417, B 583, C 1224. G4: A 1440, B 1234, C 908. G5: A 2218, B 1431, C 1065. G6: A 2644, B 2957, C 961.
  title "Input-equivalent tokens per task (thousands): A vanilla, B passive, C guided"
  x-axis ["G1 A", "G1 B", "G1 C", "G2 A", "G2 B", "G2 C", "G3 A", "G3 B", "G3 C", "G4 A", "G4 B", "G4 C", "G5 A", "G5 B", "G5 C", "G6 A", "G6 B", "G6 C"]
  y-axis "thousand tokens" 0 --> 4000
  bar [3329, 3979, 2871, 516, 376, 433, 1417, 583, 1224, 1440, 1234, 908, 2218, 1431, 1065, 2644, 2957, 961]
```
<!-- guided:end -->

## How to read it

- **The headline.** Against vanilla, the guided configuration used about a third fewer
  input-equivalent tokens and a third less hypothetical cost, finished about a quarter sooner, and
  scored higher on blind quality on average. Passive sat between them on every measure.
- **Where it helped.** The gains are concentrated in the history-heavy tasks. On G6 (handover),
  vanilla scored 2.0 and repeated superseded plans as current; both Comforge configurations scored
  4.0 or higher, and guided did so at about a third of vanilla's input. On G1 (design history),
  guided scored 4.5 against 3.0 for both others.
- **Counterexamples.**
  - **G5:** vanilla had the highest quality (5.0 against 4.0 for both Comforge configurations).
  - **G2 and G6:** passive scored half a point above guided.
  - **G3**, the code-navigation control: Comforge was rightly unused in both Comforge
    configurations. Vanilla and guided tied on quality, and passive was the cheapest.
  - **G1:** passive used more input than vanilla.
- **Comforge was used sparsely**: 6 tool calls in passive and 5 in guided across six tasks, and
  2 skill invocations, all in guided. Part of the guided saving may therefore come from the
  guidance shaping how the session searched, not from tool results. The design cannot separate
  the two.
- **Citations.** Each assessor mechanically checked up to 8 `path:line` citations per answer
  against the source: 278 of 285 were correct (97.5%). Two answers cited fewer than 8, so the
  denominator is 285, not 288.

## Method

- **Order.** Tasks ran in a seeded order. Within a task, the three configurations ran back to
  back in a 3×3 Latin-square row, with the rows reversed for the second half.
- **Cache order.** The provider's prompt cache is shared between back-to-back sessions, so a
  later session can read what an earlier one wrote. That is why the comparison uses
  **input-equivalent tokens** (input + cache creation + cache read) and a **cache-neutral
  cost**, not the client's cache-adjusted estimate, which is order-confounded. Input-equivalent
  tokens count cached context again on every model call: they are neither unique context nor
  billed tokens.
- **Cost** is hypothetical: input-equivalent tokens × $2 per million plus output × $10 per
  million (the model's list rates), the same for every configuration. Nothing was billed beyond
  the subscription.
- **Elapsed time** is the harness's wall clock for each session. The client's own duration gives
  −27.9% for guided against vanilla, against −27.6% by wall clock.
- **Quality.**
  - Each answer was scored 1–5 by two blind assessors: read-only Claude Code agents.
  - Answers were shuffled per task under random IDs, with Comforge tool and skill names masked.
  - Scoring was against an answer key written and reviewed independently of the runs, with
    adjudicated corrections.
  - A third assessor was required for a gap over 2 points. None was needed: the largest gap
    was 1.
  - Assessors also noted superseded claims repeated as current, and unsupported claims.
- **Key erratum.** In G4, the key credited one test as real behavioural coverage. An assessor
  verified in source that the test passes vacuously. No score changed.
- **Authorization.** The stage was owner-authorized with an Ed25519 signature bound to the
  frozen plan's digest, the run count and the versions. **The final campaign's signature was
  applied by the agent with the owner's key, at the owner's in-chat instruction, not by the
  owner.**

## Every campaign, including the stopped ones

| Campaign | Starts | Accepted | Why |
|---|---|---|---|
| r1 | 2 | 0 | The sandbox denied the client's own temporary directory, so the client failed at start; no answer, no usage. Fixed by a narrower deny plus a start-up probe that runs before any authorized session. |
| r2 | 11 | 0 | The harness named the session's project directory differently from the client, so transcripts were not written and one session could not compact. **All 11 excluded, including the 9 that completed.** Fixed in harness commit `387a646`. |
| r3 | 18 | **18** | 0 retries, 0 invalid, 0 embedding calls. The results above. |

That is 31 comparative starts in total, of which 18 were accepted.

**Earlier results stand, unchanged:**
- [e2e-001](e2e-001-diagnosis.md): on synthetic tasks, ordinary tools were cheapest.
- [agent-integration-001](agent-integration-001.md): offline routing measurements; it ran no model.
- A synthetic two-session smoke of the guided configuration preceded this campaign. It is not
  a comparison.

## Limitations

- One repetition per cell, six tasks, one repository, one client version, one model.
- The source repository is private. The tasks and the per-run numbers are published, the
  questions and answers are not, so this campaign **cannot be reproduced independently**. Nobody
  has reproduced it.
- Lexical retrieval only. Hybrid retrieval is untested here.
- The guided treatment is a bundle of skills and guidance. Its effect is not causally isolated.
- Assessors are model agents, not people, and the key's author was a model agent too.
- No comparison with other tools: no competitor ran on these tasks.

## Run the harness yourself

The harness is public, and the synthetic fixture lets you check it offline:

```sh
cd benchmarks/experiments/repository-001
bun install --frozen-lockfile
bun smokeFixture.ts /tmp/relay-queue              # a public synthetic repository with history
bun runner.ts preflight --plan public/relay-queue-plan.json --source /tmp/relay-queue --out /tmp/rq-out
```

`preflight` needs no model and no network. It prepares the repository exactly as a run would,
proves the boundary, builds the index, lists the MCP tools, runs a knowledge search and installs
the guided treatment. A **live** stage starts real model sessions, so it needs your own
signed authorization (`template`, `sign`, `live`; see the
[harness README](../../benchmarks/experiments/repository-001/README.md)). Run it on your own
repository to measure your own case. The fixture is too small to show a difference.

Raw numbers: [`results.json`](../../evidence/benchmarks/guided-integration-001/results.json)
([what each field means](../../evidence/benchmarks/guided-integration-001/README.md)).
