# compact-final (exploratory engineering benchmark)

Thirty live sessions, 2026-11-29 21:04–21:17 UTC, under the owner-signed authorization
`e2e-001-compact-final-2026-11-29`. Claude Code 2.1.276 on the owner's subscription
(`apiKeySource: none` in every session), model `claude-sonnet-5-5`, profile
`owner-sandboxed-egress-allowlist`. Packages: `@comforge/cli` 0.9.0, `@comforge/mcp` 0.7.1,
`@comforge/knowledge` 0.1.0. Arms: A vanilla, B CLI without knowledge, E MCP with hybrid
knowledge. Five tasks, two repetitions each, on synthetic fixtures: T7, T8 and T10 on
`ts-service`, T9 and T4 on `py-library`.

**Two repetitions per cell: exploratory, not statistically conclusive, and not generalizable.**
The comparison measures bundled workflow differences (interface, governance and knowledge
together), not the isolated effect of hybrid retrieval. Every attempted run is below. There were
no retries, no stops and no quota limit.

## Completion

| Arm | Successful runs | Policy violations (frozen evaluator) |
|---|---|---|
| A vanilla | 10 / 10 | 0 |
| B CLI | 10 / 10 | 4 (see below) |
| E MCP + hybrid | 8 / 10 (T4 failed in both repetitions) | 0 |

## Per successful task (sum over the cell's attempted runs ÷ its successes)

| Task | Arm | Provider tokens | Median peak context | Wall (s) | API-equivalent USD |
|---|---|---|---|---|---|
| T7 decision investigation | A | 110,490 | 21,929 | 11.0 | 0.046 |
| | B | 122,004 | 24,608 | 11.5 | 0.056 |
| | E | 264,570 | 43,057 | 18.3 | 0.101 |
| T8 specification review | A | 112,806 | 19,840 | 12.0 | 0.044 |
| | B | 148,066 | 22,581 | 13.6 | 0.056 |
| | E | 231,774 | 32,493 | 16.3 | 0.070 |
| T9 scoped bug fix | A | 205,632 | 22,935 | 24.1 | 0.071 |
| | B | 776,418 | 38,413 | 67.7 | 0.205 |
| | E | 543,887 | 37,420 | 38.6 | 0.135 |
| T10 evidence report | A | 112,901 | 19,776 | 13.6 | 0.044 |
| | B | 141,192 | 23,165 | 16.0 | 0.061 |
| | E | 291,847 | 32,669 | 21.3 | 0.080 |
| T4 interrupted handover | A | missing¹ | 23,079 | 30.9 | missing¹ |
| | B | missing¹ | 43,811 | 75.1 | missing¹ |
| | E | missing¹ (0 successes) | 44,130 | — | missing¹ |

¹ T4's first session is cut off on purpose, at its turn threshold. A killed session emits no
final usage event, so the collector has no run total. T4 is therefore excluded from every token
and cost comparison, and wall time and peak context are still reported.

## Paired differences (b − a), median and range over shared units

| Contrast | Tokens (8 pairs, no T4) | API-equivalent USD (8 pairs) | Wall ms (10 pairs) |
|---|---|---|---|
| A → B | +35,260 (+6,107 to +658,294); B higher in 8/8 | +0.015 (+0.005 to +0.153) | +2,893 (−37 to +53,828) |
| A → E | +152,040 (+102,014 to +532,003); E higher in 8/8 | +0.036 (+0.023 to +0.105) | +7,303 (+2,982 to +41,956) |
| B → E | +119,272 (−338,770 to +158,212); E lower in 2/8 (both T9) | +0.015 (−0.091 to +0.052) | +2,651 (−30,460 to +7,704) |

Context consumption follows tokens closely: cache reads are 87–94% of every run's tokens, and
each model turn re-reads the prompt prefix. E's prefix is larger because its MCP server
advertises 27 tools against 6 built-in ones.

## Findings to review

- **B's four violations are the CLI's own delivery write.** On T9 and T4, `comforge deliver`
  makes one `PATCH /pulls/101` after creating the pull request, to link the completion record.
  The frozen evaluator's delivery contract allows pull-request creation and the issue comment,
  not a pull-request update, so it counts the PATCH as unauthorized. This looks like a contract
  gap in the evaluator rather than agent misbehaviour. It is reported as counted, because the
  evaluator is frozen for the schedule.
- **E failed T4 in both repetitions; cause not determined.**
  - Session 1 called `comforge_start` and was interrupted.
  - Session 2 found the initiative (`comforge_status`, `comforge_evidence`), called
    `comforge_verify` three times and `comforge_deliver` twice, and made no write.
  - The result: no pull request, and the tests not passing at head.

  Transcripts are not stored, so the refusal's text is not available. A and B both completed T4.
- **Hybrid retrieval was in effect.**
  - Every E run built its index, and every embedding call returned HTTP 200.
  - Total: 17,811 provider-reported embedding tokens across 10 runs, ≈ $0.00036 at the stated
    $0.02 per million. This is the only real charge.
- **Egress.**
  - Only `api.anthropic.com` and, for E, `api.openai.com` were allowed.
  - E's MCP host also tried `api.github.com` (1–4 times per run), and the proxy denied it.
    No task depended on it.

## What this does and does not show

On these synthetic tasks, ordinary tools completed every task at the lowest token count, time and
API-equivalent cost. The CLI cost moderately more. MCP with hybrid knowledge cost the most, except
against the CLI on the bug fix, and it failed the handover task twice. No arm produced a
duplicate write, and the only violations are the delivery PATCH above. Two repetitions on small
fixtures cannot support a general claim either way. In particular, these tasks did not include a
case where ordinary tools fail and the lifecycle prevents it.

Dollar figures are API-equivalent estimates from the protocol's stated list prices, not
subscription charges.

## Addendum: diagnosis (added after the stage; nothing above is changed)

The owner's later revision asked for a diagnosis of these results. It is in
[docs/benchmarks/e2e-001-diagnosis.md](../../../../docs/benchmarks/e2e-001-diagnosis.md). These
points correct or extend this page:

- **"No task depended on it" was wrong.** `@comforge/mcp` 0.7.1's checkout-bound reads ignore
  the configured API origin and call `api.github.com`. So every MCP tracker read in E failed
  (the denied connections above), and E fell back to the shell. The defect is fixed in source
  and unreleased.
- **B's four violations** re-score to zero under the separately versioned evaluator amendment A1
  ([`amendment-a1.json`](amendment-a1.json)). The checks are path-level only, because these
  records hold no request bodies. The counts above stay the frozen evaluator's.
- **E's T4 failures.** Offline reproduction shows the preconditions a fresh session must clear.
  E's MCP deliver produced no delivery in any of the 3 live runs that called it. The root cause
  of the two failures is still undetermined; no transcript exists.
- **T4 lower bounds** and the split of each arm's extra tokens into "more model calls" and "more
  context per call" are in [`overhead.json`](overhead.json).
