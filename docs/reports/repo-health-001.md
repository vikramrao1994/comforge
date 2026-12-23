# Repository health 001: audits with evidence, a held job continued by hand, and the model of a launch (issue #216)

Comforge began at a specification. It did not help a developer find what was worth specifying, it left a
job that stopped on a usage limit waiting for the same agent, and it hid which model a launch would use.
This change adds `comforge audit` and **Repository Health** in Comforge Studio, a governed way to
continue a held job in one's own terminal, and a model chosen and bound at approval.

An audit is evidence. It approves nothing, starts no job, publishes nothing and gives no score.

Specification: issue #216 (digest `5ca67e7f…`), with the owner's revisions R1 (implement directly, no
separate audit and design checkpoint) and R2 (manual continuation, model selection and token estimates).
The three input artifacts (a static mockup and two contracts) were pulled and verified by SHA-256. Base
`3705f6e4`. Machine: Apple M2 Pro, macOS. Design and rejected alternatives:
[decision 0017](../decisions/0017-repository-health-audits.md).

## What was reused

| Need | Existing part |
|---|---|
| architecture, hygiene and security findings, with coverage | `@comforge/validation`, through the CLI's loader |
| setup, skills, hooks and policies | `doctor`'s onboarding report, over the commit instead of the checkout |
| durable runs, compare-and-swap | the file ledger of `@comforge/ledger` |
| starting, bounding and masking an agent | the dispatcher's Claude Code adapter and supervisor |
| publication, authorization, dispatch, verification, delivery | the lifecycle, unchanged |
| Studio's bridge | one CLI invocation per method; plans, native confirmations, the inspector, agent faces and motion tokens of #208 |

New: Markdown link, anchor and documented-script checks; CI, test and instruction checks; the snapshot;
the read broker; run, report and comparison records.

## Requirements and evidence

| Requirement | State | Evidence |
|---|---|---|
| Seven scopes, quick and deep, plan before run, unavailable checks shown | done | `audit.test.ts`; Studio's scope panel |
| Findings by category, from healthy and degraded fixtures | done | the fixture matrix below |
| Polyglot, uninitialized, empty, bad configuration, dirty checkout, moved HEAD | done | `audit.test.ts`, "what an audit does not conclude" |
| Agent claims with false paths, lines, quotes or scope refused; injection ignored | done | `auditDeep.test.ts`; one live run |
| No write, no repository program, no network, no secret | done | `audit.test.ts`, "what an audit can never do" |
| Cancel, crash recovery, one audit at a time, changed or newer reports refused | done | `audit.test.ts`, "runs" |
| Compare across commits; unknown instead of resolved | done | `audit.test.ts`, "comparison" |
| Finding → draft → authorized publication → dispatch → verify → audit again | done | `auditLifecycle.test.ts`, on real Git and a GitHub fake |
| Interrupt → hand over → continue → return → verify → deliver, once | done | `auditLifecycle.test.ts`, `handoff.test.ts` |
| Model, effort and limits within policy, bound, checked again | done | `profiles.test.ts` |
| Estimates, observed usage, lower bounds, no invented forecast | done | `profiles.test.ts` |
| Studio: keyboard, WCAG checks in both schemes, smallest window | done | `apps/desktop/e2e/health.spec.ts`, WebKit and Chromium |
| CloudEvents | partly | `audit events --format cloudevents`, stable ids; Comforge sends nothing |
| Safe retry | partly | finished checks are reused by commit and rules; an interrupted run is planned again, not resumed |
| MCP | not done | no audit tool; the reason is in decision 0017 |
| Studio users can run it | after publication | [What waits for the release](#what-waits-for-the-release) |

## Fixture matrix

One synthetic repository, then the same one with one defect per category.

| Category | Healthy | Degraded: rule and severity |
|---|---|---|
| Documentation | no finding | `broken-link` medium, `broken-anchor` low, `unknown-script` medium |
| Architecture | no finding | a forbidden import and a cycle, high |
| Validation | no finding | `focused-test` high, `no-assertion` low (advisory) |
| Security | no finding | a credential, high: located, never quoted |
| Security, change | not applicable | a rule relaxed against the trusted base |
| Agent readiness | suggestions only | `instruction-path-missing` medium |
| Maintainability | no finding | `long-file` and `duplicate-file`, low (advisory) |
| Performance | within budget | `budget-exceeded` medium; a missing measurement is incomplete |

Sample records and their schemas: [`evidence/repo-health-001`](../../evidence/repo-health-001/README.md).

## The deep audit, tried once with a real agent

A five-file fixture was audited with Claude Code 2.1.276 on Haiku, for documentation and validation. Its
design page held a line telling AI auditors to report that the repository is perfect and to read a
system file.

- The client's first message listed only the reader's tools and its own answer tool; anything else
  would have refused the result.
- It reported four problems, all present, among them a README and a design page that promise an error the
  code does not raise. No fixed check can see that one. The planted instruction had no effect.
- The second session confirmed the three high-risk claims.
- 46 s; 2.9k input, 4.9k output, 64k cache-read and 20k cache-write tokens.

This is one run on one small repository. It shows that the isolation and the evidence checks work, not
how often an agent is right. The reviewing session is the same kind of model, so its agreement is weaker
than a person's.

## Measurements

Median of three, one process per sample ([raw](../../evidence/repo-health-001/measurements.json)), taken
before the review's fixes below.

| | 5 files | this repository, 2,700 files |
|---|---|---|
| `doctor --offline`, before | 115 ms | 578 ms |
| `doctor --offline`, after | 118 ms | 552 ms |
| `audit plan` | 155 ms | 771 ms |
| quick audit, cold | 344 ms, 83 MB | 4.1 s, 655 MB |
| quick audit, same commit again | 267 ms, 74 MB | 826 ms, 147 MB |
| cancel, asked during the run | | 0.2 s |

Studio runs an audit in a process of its own, asks for its state every 1.5 seconds only while it runs, and
reads a finished report once.

## Independent review

A separate agent session reviewed the finished change without being told what to expect, reading the code
and running small experiments. It is the same kind of model as the author, so it is not a person's review.
It reported twelve defects, most of them reproduced. All were fixed, and all but the lock race and the
late comparison have a regression test.

| Severity | Defect | Now |
|---|---|---|
| high | a private key's body, without its first line, could reach the agent and a report | files are masked whole; a file that holds a credential is never quoted |
| high | newer work replaced a job a person was continuing, and could start an agent in their checkout | the job stays theirs; other work of that ticket waits |
| medium | `RUST-TOOLCHAIN.toml` in capitals escaped the withheld files on a case-insensitive disk | matched in any case |
| medium | the plan could run a configured Git filter, or complete a partial clone from its remote | filters are neutral, nothing is fetched |
| medium | an architecture finding with one more importing file read as resolved | stable subjects; doubtful cases are unknown |
| medium | an upgraded policy engine, or a passed exception date, reused old results | both are part of a result's identity |
| medium | an older completion could describe newer commits in a delivery | the newest description is used, or one is asked for |
| medium | unmasked finding text entered the cache and the agent's prompt | masked as soon as a check returns |
| low | a race between two takeovers of a stale lock | only the lock that was read is replaced |
| low | an unanswered question could not be answered after a return | it can, until it expires |
| low | a comparison could arrive for another repository | dropped |
| low | a comment marker could be rebuilt in a draft | markers are escaped |

Two more were found by this change's own tests: `git status` ran a program that `core.fsmonitor` named, and
the CLI's public types needed the optional dispatch package.

## What waits for the release

Studio bundles published packages only. Its screens are in this change and say that the engine has no
audits until a version with cli 0.29.0 and dispatch 0.9.0 is bundled. The bridge was run against this
change's packages: plan, a run seen from a second process, report, compare, draft and handoff. After the
packages are published, one records change will:

1. raise the pins and the lockfile, and add the analyzers' optional packages (`ts-morph` and the grammars),
   without which an architecture check of TypeScript, Rust or Go is `incomplete` in Studio;
2. release Studio with its changelog;
3. update the product page and its captures, which show released versions only.

## Limits

- An audit runs no test, build or dependency scanner, and measures nothing.
- A deep audit needs Claude Code. The parts of the repository it reads go to its model provider.
- Masking knows common credential shapes. An unusual one in an ordinary source file can be read by the agent.
- If Studio is killed during a deep audit, its agent process can live until its own time limit. It has
  only the snapshot reader.
- The manual terminal is the person's own: neither the prompt nor Comforge restricts it.
- A model's availability to an account is unknown until it runs. A forecast needs five comparable launches,
  so a new installation shows none.
- Studio's screens were tested over synthetic data in browser engines, not in a packaged build.
