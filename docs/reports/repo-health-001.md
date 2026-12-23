# Repository health 001: audits with evidence, a held job continued by hand, and the model of a launch (issue #216)

Comforge began at a specification. It did not help a developer find what was worth specifying, it left a
job that stopped on a usage limit waiting for the same agent, and it hid which model a launch would use.
This change adds `comforge audit` and **Repository Health** in Comforge Studio, a governed way to
continue a held job in one's own terminal, and a model chosen and bound at approval.

An audit is evidence. It approves nothing, starts no job, publishes nothing and gives no score.

Specification: issue #216 (digest `5ca67e7f…`), with the owner's revisions R1 (implement directly, no
separate audit and design checkpoint), R2 (manual continuation, model selection and token estimates) and
R3 ([targeted verification and safety](#revision-r3-the-native-application-over-the-candidate-packages)).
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
| Studio users can run it | with Studio 0.1.10 | [What waits for the release](#what-waits-for-the-release) |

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

## Revision R3: the native application over the candidate packages

R3 asked for proof with the real native layer and a real terminal client, and for four fixes.
[`tooling/desktop-candidate.ts`](../../tooling/desktop-candidate.ts) packs cli 0.29.0 and dispatch 0.9.0
as they would be published, installs them into a copy of Studio's engine, and drives Studio's native
routes over them. The person's dialogs are scripted; repositories and GitHub are synthetic. It is run by
hand, not in CI: with a scripted agent client (13 s), and once more with `--live`.

| Requirement | State | Evidence | Real or synthetic |
|---|---|---|---|
| Plan, run, progress, findings, draft, comparison, new session | done | `candidate_audit` | real engine and native layer |
| Key named on run and cancel; wrong key or repository, moved head, second start, rerouted checkout | done | `candidate_audit` | real engine and native layer |
| Deep audit: native confirmation, declined, unapproved, cancelled, isolation unavailable, secrets withheld | done | `candidate_deep`; `auditDeep.test.ts` | scripted agent; `--live`: Claude Code 2.1.276 on Haiku |
| Job taken over, continued, returned, verified, delivered once, no second launch | done | `candidate_takeover`, `candidate_return` | scripted; `--live`: Claude Code 2.1.276 on Sonnet, non-interactive. GitHub is a fake |
| Active lease, uncertain effect, changed head, expired approval | done | `handoff.test.ts` | fakes |
| Read-only handoff of an audit | done | `candidate_audit`, `handoff.test.ts` | real engine |
| Context pack written privately and atomically | done | `privatefile.rs`, `tests.rs` | real files |
| Another agent or job clears the choice; late answers dropped | done | `health.test.ts`: two of its three new tests fail on the earlier component | real component, fake engine |
| No total from interrupted launches; no double counting | done | `profiles.test.ts` | recorded shapes |
| Requested and observed model, shown apart | already there | the job's page | |
| Product page | text only | `apps/website/tests/e2e/desktop.spec.ts` | pictures there must be of a release |
| Packages published, compatible Studio released, packaged smoke test over them | packages done; Studio 0.1.10 prepared | [the release](#what-waits-for-the-release) | |

The live handover, last of seven runs: the client read the specification, completed the page the dead
agent had left half written, committed it, and left its outcome. The dispatcher verified that commit with
the repository's own check and opened one pull request on the fake. Seven runs are not a success rate:
each of the first six changed the product or the tool.

| Found by running it | Now |
|---|---|
| The prompt linked the issue and did not say to read it; one agent invented the behaviour | the takeover writes the verified specification beside the prompt's other files, and the prompt starts there |
| The prompt's last step was easy to miss, and gave a command where a path was needed | it is a numbered step with literal paths |
| Clients refuse to write in the Git directory without a person's yes | the prompt and the guide say so; the live run allowed that one file |
| Work returned without an outcome could be delivered only by another agent launch | take it over again, add the outcome, return it: no commit and no launch |
| The live client's `comforge` read the person's own dispatcher queue (read only; nothing changed) | the tool gives it empty configuration and state folders |

Also fixed: OpenCode reports reasoning beside its output, not inside it, so its totals were too low.

The numbers of that run's deep audit, on a small repository: 3 claims; 1.4k input, 4.4k output, 95k
cache-read and 14k cache-write tokens.

## What waits for the release

dispatch 0.9.0, cli 0.29.0 and mcp 0.23.1 were published on 2026-12-23. Each tarball was read back file by
file against its Git release and its provenance ([records](../../releases/records/)). Studio 0.1.10 then
moved to them, in a change of its own:

| Item | State | Evidence |
|---|---|---|
| Exact pins and lockfile, with the parsers for TypeScript, Rust and Go | done | the staged engine; an architecture finding in the run below |
| Native layer over the published packages | done | `bun tooling/desktop-candidate.ts --published`: audit, deep audit, comparison, handover and return; one launch, one pull request. The agent is a script and GitHub a fake |
| Packaged application, built on one Mac | done | its engine verifies, three altered copies are refused, the seal is intact; no window was opened, and no disk image was made (Finder did not answer) |
| Packaged application on every platform, with a window | in the release workflow | it must pass there before anything is published |
| Captures and tour on the product page | after Studio 0.1.10 is published | they are made from the published release's commit |

The grammar packages also hold prebuilt native add-ons for six platforms and their C sources. Nothing loads
them, so the engine is staged without them, and the build refuses any native add-on.

## Limits

- An audit runs no test, build or dependency scanner, and measures nothing.
- A deep audit needs Claude Code. The parts of the repository it reads go to its model provider.
- Masking knows common credential shapes. An unusual one in an ordinary source file can be read by the agent.
- If Studio is killed during a deep audit, its agent process can live until its own time limit. It has
  only the snapshot reader.
- The manual terminal is the person's own: neither the prompt nor Comforge restricts it.
- A model's availability to an account is unknown until it runs. A forecast needs five comparable launches,
  so a new installation shows none.
- Studio's screens were tested over synthetic data in browser engines, and its native layer over the
  published packages. No test drives the two together in a packaged build.
- The live terminal client ran non-interactively. A person's session differs in who answers its questions.
