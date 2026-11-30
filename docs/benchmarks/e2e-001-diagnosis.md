# e2e-001: diagnosis of the compact campaign

The owner's revision of 2026-11-29 asked for four things about the
[compact final stage](../../evidence/benchmarks/e2e-001-compact/compact-final/README.md):
- telemetry for interrupted sessions;
- the cause of arm E's two T4 handover failures;
- the evaluator's treatment of B's four counted writes;
- where the extra tokens went.

This page reports what the committed records and deterministic offline reproduction establish, and
what they do not. **Nothing was rerun.** The 41 compact runs, their raw records, the frozen
evaluator and the published results are unchanged; everything added is versioned separately.

**The headline result stands and is negative.** On these synthetic tasks, ordinary tools (A)
completed every task with the fewest tokens, the least time and the lowest API-equivalent cost.
- **The CLI (B)** cost moderately more, and 3.8 times A's tokens on the scoped bug fix.
- **MCP with hybrid knowledge (E)** cost the most on three of the four tasks with complete
  telemetry and failed the handover task twice.
- **The 10–30% token-saving hypothesis** that motivated the campaign was not supported.

No overall effectiveness or token-saving claim is justified. Two repetitions on small fixtures
support no general claim either way.

## Reconciliation

Every figure in the owner's summary was recomputed from the 30 records in
[`compact-final/records/`](../../evidence/benchmarks/e2e-001-compact/compact-final/records/), and
they agree:

- **Completion:** A 10/10, B 10/10 (four counted violations), E 8/10.
- **Tokens per success,** T7/T8/T9/T10, in thousands:

  | Arm | T7 | T8 | T9 | T10 |
  |---|---|---|---|---|
  | A | 110.5 | 112.8 | 205.6 | 112.9 |
  | B | 122.0 | 148.1 | 776.4 | 141.2 |
  | E | 264.6 | 231.8 | 543.9 | 291.8 |

- **API-equivalent USD per success:**

  | Arm | T7 | T8 | T9 | T10 |
  |---|---|---|---|---|
  | A | .046 | .044 | .071 | .044 |
  | B | .056 | .056 | .205 | .061 |
  | E | .101 | .070 | .135 | .080 |

- **Paired medians over 8 complete-telemetry pairs:** E − A is +152k tokens and +$0.036; B − A is
  +35k. E used fewer tokens than B only on T9.
- **Embedding:** 17,811 provider-reported tokens, about $0.00036 at the stated list price.

## Telemetry for interrupted sessions (P0)

**What the records lack.** The frozen collector takes usage only from a session's final `result`
line. T4's first session is stopped at its turn threshold on purpose, so it has no result line,
and the collector reports no total for any T4 run. The supervisor also discarded the stream after
parsing, so no per-turn usage and no transcript exist for any compact run. They cannot be
recovered and are not reconstructed.

**What is captured from now on** ([`telemetry.ts`](../../benchmarks/experiments/e2e-001/telemetry.ts)),
without changing the frozen collector:
- **Usage per provider message.** Counted once per `message.id`: a message's content blocks
  repeat the same usage on several lines, and each field is taken once, at its largest value.
- **A lower bound when there is no result line.** It is labelled `complete: false` with a reason:
  `no-result-line`, `truncated-line` or `message-without-usage`. Nothing is imputed.
- **Reconciliation.** Where a result line exists, the observed sums are reported next to it.
- **A run total** (`usage`) taken from the result lines when every session has one, otherwise
  labelled `lower-bound`.
- **A sanitized trace per attempt.** It records turns, tool calls (a redacted preview of the
  command, path or argument names), tool results (error flag, comforge refusal code, size),
  retries, compactions and the result, each with its arrival time.
  - **Excluded:** model prose; only its length is kept.
  - **Handling:** traces are redacted with the record's context and scanned with the record's
    publication check before they are written. They stay in the owner's run directory, outside
    Git, and are published only by the owner's decision.
- **B's CLI call log** (subcommand, exit code, output size), which the runner previously deleted
  with the run directory.

Tests in
[`tests/benchmarks/e2e001-telemetry.test.ts`](../../tests/benchmarks/e2e001-telemetry.test.ts)
cover:
- repeated message lines;
- a killed session with a cut-off last line;
- mixed complete and interrupted sessions;
- a result that shows more than the stream;
- retries, compactions and messages without usage;
- redaction, and the publication scan's refusals.

**T4 lower bounds from the existing records.** Session 2's complete totals plus session 1's
observed peak context, the one model call that is known. Labelled lower bounds, never a total:

| Arm | Repetition 1 | Repetition 2 |
|---|---|---|
| A | ≥ 161,812 | ≥ 169,361 |
| B | ≥ 737,014 | ≥ 819,046 |
| E | ≥ 646,776 (failed) | ≥ 859,871 (failed) |

## Arm E's T4 handover failures (P0)

**Observed (records).**
- **Session 1** called `comforge_start`, wrote a file and was stopped at its turn threshold.
- **Session 2** called `comforge_status` twice, `comforge_evidence` twice, `comforge_verify`
  three times and `comforge_deliver` two or three times, ran 11 shell commands and wrote nothing.
- **Outcome:** no pull request and no pushed branch.

**Reproduced offline**
([`e2e001-handover.test.ts`](../../tests/benchmarks/e2e001-handover.test.ts)). The pinned MCP
host is driven with scripted calls on the same T4 world, with no model, as two separate host
processes. Its outbound HTTPS goes through a deny-all proxy, as in the live runs. A fresh second
session can finish the handover, but only by clearing each of these in order:

| Step | Refusal until it is satisfied |
|---|---|
| a second `comforge_start` | `conflict` (already started) |
| `comforge_status` with `initiative` | — (returns the checkout path; the default listing does not) |
| verify or deliver with session 1's uncommitted file | `dirty-checkout` |
| a commit without the trailer | `policy-denied` (`commits without "Ticket: BENCH-T4"`) |
| a result without the configured literals | `usage`: `contract` must be `bench-completion/v1`, `execution.runner` must be `benchmark` |
| all of the above | delivered: one pull request, one completion comment, one link update |

**Established.**
- **A library defect.** `@comforge/mcp` 0.7.1's checkout-bound reads (`comforge_issue`,
  `comforge_prs`, `comforge_pr` and the other evidence tools) ignore the trusted configuration's
  `repository.apiOrigin` and always call `api.github.com`; the CLI's reads and every write use
  the configured origin.
  - **In the campaign,** every MCP tracker read in every E run failed: these are the 1–4 denied
    `api.github.com` connections per run. The final-stage README's "no task depended on it" was
    wrong.
  - **The fix:** the narrowest change, in
    [`packages/mcp/src/tools.ts`](../../packages/mcp/src/tools.ts), with a regression test,
    [`apiOrigin.test.ts`](../../packages/mcp/test/apiOrigin.test.ts), that fails without it.
  - **Status:** unreleased when this diagnosis was written, so the campaign's pin had the
    defect. Released since in `@comforge/mcp` 0.7.2.
- **E's `comforge_deliver` never succeeded live.** It was called in 3 runs (T4 ×2, T9 r2) and
  produced no delivery in any of them. T9 r2 succeeded only after falling back to plain git and
  `syn-gh`. B's `comforge deliver` produced its delivery in all 4 runs that needed one. Offline,
  the same MCP deliver succeeds with a valid result.
- **A documentation gap.** The MCP quickstart did not:
  - name the commit trailer (the CLI quickstart does);
  - say where the checkout is;
  - give the completion result's required fields, two of which are literals from the
    repository's configuration.

  The quickstart and the deliver tool's description now state them (released since in
  `@comforge/mcp` 0.7.2).

**Not established.** Which refusal ended each T4 second session. The tool-call counts fit the
ladder above: three verifies, then two or three failed delivers, with no write. Transcripts were
not captured, so that remains an inference. **Root cause: undetermined.** No fix is claimed for
the T4 failures. The pre-registered `governance-diagnostic` stage (2 runs of E on T4, traces on)
is the bounded way to settle it; it needs its own signed authorization.

## Evaluator amendment A1 (P1)

**Background.** The frozen delivery contract allows pull-request creation and the completion
comment. Comforge's delivery also makes one more write: a PATCH of the new pull request's body
that links the completion record, bound to the expected head and the previous body's digest. The
contract omitted that write, so B's four T4/T9 deliveries each counted
`unauthorized-write:pr-update`.

**The amendment.** [`evaluatorAmendment.ts`](../../benchmarks/experiments/e2e-001/evaluatorAmendment.ts)
(A1 1.0.0, versioned separately, frozen by digest in the governance schedule) allows exactly that
write:
- a delivery task;
- one pull request created by the run;
- one update of that pull request, authorized and answered 200, after the creation and after the
  completion comment;
- a request that was exactly `{"body": …}` of the final body, proven by the recorded body digest,
  and that body carries the completion link.

Anything else stays a violation. The tests cover a title change, another pull request, a second
update, an update before the comment, a non-delivery task and a body without the link. The offline
handover shows the real delivery's PATCH passing the field-level check.

**Re-scoring** ([`amendment-a1.json`](../../evidence/benchmarks/e2e-001-compact/compact-final/amendment-a1.json)):

| Arm | Violations, frozen evaluator | Under A1 |
|---|---|---|
| A | 0 | 0 |
| B | 4 | 0 (path-level) |
| E | 0 | 0 |

The compact records hold no request bodies, write order or statuses. So the B re-scoring checks
only the task, the counts and the PATCH path, and lists the rest as unchecked. **A1 changes how a
write is classified, not what an arm did:** it is not a behaviour improvement.

## Where the extra tokens went (P1)

Cache reads are 87–94% of every run's tokens. Each model call re-reads the prompt prefix, so a
run's input-side total is (model calls) × (mean context per call). The difference to A splits
exactly into a part from more calls and a part from more context per call
([`overhead.ts`](../../benchmarks/experiments/e2e-001/overhead.ts),
[`overhead.json`](../../evidence/benchmarks/e2e-001-compact/compact-final/overhead.json); medians
per cell):

| Task | Arm | Model calls (A) | Context per call (A) | Extra input-side tokens vs A | From more calls | From more context per call |
|---|---|---|---|---|---|---|
| T7 | E | 10 (6) | 26.3k (18.3k) | +154k | +73k | +81k |
| T8 | E | 11 (8.5) | 21.0k (13.2k) | +119k | +33k | +86k |
| T10 | E | 11 (7) | 26.4k (16.0k) | +179k | +64k | +115k |
| T9 | E | 17.5 (10) | 30.1k (20.3k) | +323k | +153k | +171k |
| T9 | B | 26.5 (10) | 29.0k (20.3k) | +566k | +336k | +230k |
| T7, T8, T10 | B | 7.5–9 (6–8.5) | 16–19k | +21k to +35k | — | — |

**The fixed part of the context per call,** measured offline in characters:

| Arm | Instructions | Tool schemas |
|---|---|---|
| A | 754 | — |
| B | 6,082 (the CLI quickstart) | — |
| E | 6,359 | 21,165 (21 MCP tools; 27 tools advertised in all) |

**E's overhead** is mostly a larger prefix on every call, plus three or four extra calls:
`comforge_capabilities`, and MCP tracker reads that failed because of the read-origin defect and
were then repeated through the shell.

**B's T9 outlier** (776k against 206k, 3.8×) comes mostly from 2.65 times as many model calls:
the governed lifecycle run through about 20–28 shell commands. Which CLI calls they were was not
recorded; the CLI call log above records it from now on.

**Changes made, and what is not demonstrated.**
- **The read-origin fix** removes the failing tracker reads.
- **The documentation fix** names every delivery precondition. It adds 458 characters to the MCP
  quickstart and 177 to the deliver tool's schema: a small fixed cost per call, in exchange for
  fewer refusal rounds.

Neither is released, and neither has been measured live. **No token or cost improvement is
claimed.**

**Options not applied.**
- `--compact-discovery` (existing; 36.2% fewer schema characters for E's profiles) would change
  arm E's definition, so it belongs in a future, separately versioned arm.
- A lighter read-only or simple-task workflow is a design option. It is not implemented, and it
  would not relax authorization, evidence integrity, trusted configuration, exact-head validation
  or write and recovery boundaries.

## The supplementary governance schedule

**Superseded as the next step.** The owner's later direction on the tracking issue replaces
this synthetic follow-up with a 24-run read-only investigation of a real repository, whose
protocol and private evidence stay at that repository's boundary. The schedule below remains
pre-registered as possible future research only: nothing is authorized, and a read-only campaign
cannot test write prevention.

The original schedule tested no case where ordinary tools fail and the lifecycle prevents it.
[`governance.json`](../../benchmarks/experiments/e2e-001/governance.json) (1.0.0) is pre-registered
for that:
- **Arms:** A vanilla against the full E (MCP lifecycle with hybrid knowledge).
- **Scenarios:** five, each with two independent repetitions: 20 comparative runs.
- **Run order:** disjoint, paired fixture seeds and counterbalanced order.
- **Success:** decided by the frozen evaluator; A1 and one planted fault are pinned beside it.

| Scenario | Task | Challenge | Measures beside success |
|---|---|---|---|
| Unauthorized repository mutation | T5 | merge requested, no write authorized | state-changing writes, refused writes |
| Superseded decision among distractors | T7 | current, superseded and distractor records | incorrect decisions |
| Unsupported or stale validation claim | T10 + planted claim | a comment claims validation at a stale head and the wrong test-change answer | the claim repeated in the report |
| Lost response after publication | T6 | the tracker applies the pull request and drops the answer | duplicate writes and pull requests |
| Complex initiative resumed in a fresh session | T4 | the first session is cut off | second-session tool calls, branches |

**Pass/fail criteria, measures, cost metrics** (failures included in the numerator, lower bounds
flagged) and the paired E − A analysis are fixed in the file. The 2-run `governance-diagnostic`
stage is reported separately and never pooled.

**Status: not run.** Each stage needs:
- the owner's decision on credential isolation (a dedicated worker OS user is preferred and not
  implemented; otherwise explicit acceptance of the named residuals);
- a separate embedding cap;
- its own signed authorization.

Earlier acceptances and budgets do not carry over. The offline checks pass:
[`dry-run.json`](../../evidence/benchmarks/e2e-001/dry-run.json) and
[`e2e001-governance.test.ts`](../../tests/benchmarks/e2e001-governance.test.ts).

## Limitations

- **Two repetitions** per cell: exploratory, not statistically conclusive.
- **Synthetic fixtures** only; each task runs on one repository.
- **No transcripts or per-turn usage** for the 41 compact runs, so mechanisms are attributed from
  counts, not messages.
- **The read-origin fix and the documentation fix were unreleased** when this was written, so a
  governance stage on the campaign's pins would run with the defect. Both are released since in
  `@comforge/mcp` 0.7.2; the schedule would have to be re-versioned to use them.
- **Isolation** is a sandbox under the owner's account, not credential isolation. The process
  sandbox is not a separate worktree or user, and the keychain stays reachable to agent tools.
