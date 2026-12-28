# Verification 001: an optional model checker beside the checks (issue #232)

Issue #232 asked for an independent look at Comforge's rules: a second engine for the dependency rules, and models of policy
changes and of the dispatcher that are walked to their end, in Blood, an experimental language with a model checker in its library.
It had to stay optional, off by default and without authority, and never to call something proved that is not.

**Result.** `@comforge/verification` and `comforge verification` do that, and nothing changes for whoever does not enable it. The
two dependency engines agree on every graph that both judge. The policy model holds, and each of its nine guards is needed.
**The dispatcher models found two gaps in the dispatcher, and both happened in the real one.** The work also showed two
gaps in the checks themselves. At the owner's request all four are closed in this same change.
Two independent reviews found that the first version was stricter than the code in one place and lost facts in another. Both are
corrected. Every target of the benchmark plan is met but one.

## Is Blood fit for this?

Read in its source at 0.0.25 (`427981f4`) and tried, before anything was built on it:

| Question | Found |
|---|---|
| License | MIT |
| Does `Proved` mean that every state was seen? | Yes: breadth first, whole states compared, `Proved` only when nothing is left. The counts were right for grids of 100, 99,856, 1 million and 9 million states |
| At a limit | `Bounded`, also one state short of the end |
| Counterexample | the shortest one, but not where it began: the engine replays it from each start and keeps one that ends in the fault |
| Time and memory | no limits of its own: the host has them |
| Origin | checksums for its archives, no signed provenance |
| Platforms | macOS on Apple silicon, Linux on x86-64 and arm64; Windows is experimental and not used |
| Same bytes from the same sources | yes from a clean start, on macOS (three builds) and Linux arm64 (two); not with the compiler's cache |
| Age | first published on 12 December 2026, pre-alpha, no promise of compatibility |

The specification named 0.0.23; 0.0.25 was the latest and is pinned.

## What it found

| Model | Within | Answer | States |
|---|---|---|---|
| `graph-policy/v1` | Comforge's own graph: 594 files, 1,958 imports, TypeScript and Rust | proved; both engines agree | |
| `policy-relaxation/v1` | 3 candidates, all modes | proved | 66,048 |
| `dispatcher-lifecycle/v1` | 1 job, 2 workers, 3 attempts | proved | 16,890 |
| `dispatcher-lifecycle/v1` | 2 jobs, 2 workers, 1 attempt | proved | 202,704 |
| `dispatcher-launch/v1`, before the fix | 1 job, 2 workers, 3 attempts | **counterexample** in 11 steps | 1,517 seen |
| the same, fixed | the same | proved | 33,770 |
| `dispatcher-completion/v1`, before the fix | the same | **counterexample** in 15 steps | 2,832 seen |
| the same, fixed | the same | proved | 18,774 |

With any of the 19 guards of the models left out there is a counterexample.

## Four gaps, closed here

Each has a test that failed before its fix.

| Gap | Found by | Now |
|---|---|---|
| **A second agent.** A launch is recorded and its agent started in two steps. A worker that stalled between them, past its lease, started its agent beside the one that a retry started | the launch model, then in the real dispatcher | the lease is renewed right before the start. A process that cannot be recorded is killed at once, and one that reads its task from standard input does not get it before |
| **Completed over other work.** `dispatch recover` and `dispatch reconcile` completed a job on an earlier publication and did not look at the checkout, where a newer commit could stay that nobody had checked. What was delivered had been verified | the completion model, then in the real dispatcher | both, and automatic recovery, compare the checkout with the published head. `recover` holds the job as `blocked` and names both heads; `reconcile` refuses |
| **Imports of files that no analyzer lists.** `comforge architecture` did not judge an import of JSON or, with `extensions: [".ts"]`, of a `.js` file: such an import into a forbidden domain passed | the oracle beside the existing engine | such a file counts for the domain of its folder |
| **An added domain that lifts a ban.** Inside another domain it can take files out of one that may not import something, and let them. The comparison of policies called that `tightened`, so nobody was asked | reading the comparison for the policy model, which assumes it is right | `mixed`, which needs the owner's approval, checked against what random policies really allow |

A third session of a model, which had not written them, then reviewed the four fixes and showed ten more things by running them.
Seven are fixed, each with a test that fails without its fix:

| Found | Now |
|---|---|
| automatic recovery still completed a job over uncommitted work | it compares as well, and leaves the job to the owner |
| a retry could deliver what a cut-off agent left, described by an earlier attempt | it asks an agent again |
| an added domain also lifts a ban when a `mayImport` or an exception already names it, or over files that an `unmodeled-dependency` rule watches | every pair of folders is asked, before and after |
| two domains with one id or root could hide a relaxation as `equivalent` | `unknown` |
| `reconcile` had no way on when the checkout's Git configuration had changed, which another `comforge start` does | `--confirm`, after the owner looked |
| a run cancelled while it was being recorded still got its task | it gets end-of-file |
| a stray file was reported as newer work without saying so | `uncommitted` is named |

Three stay as they are: OpenCode's task among its arguments and Claude Code's wait of 3 seconds are in the
[known limitations](../troubleshooting/known-limitations.md), and an import of another domain's build output counts, although the
analyzers skip that folder.

The third gap makes the check stricter: a repository can have findings after the update that it did not have before.

## Two engines, one graph

15 generated graphs with known faults, and random ones with every kind of edge, exceptions, nested domains and missing
analyzers: 2,000 of seed 7 and 1,000 of seed 232 on macOS, 1,000 on Linux, repeated after the fixes. **No disagreement, and every planted fault was
found.** A disagreement would come with the smallest graph that has it; that was tried with an oracle made blind on purpose.

## Measured

Apple M2 Pro, macOS 26.5.1, Bun 1.4.1; 20 samples after 3. The graphs and the default commands were measured before the four fixes, the models after them. Median of the five profiles, lowest to highest, and the worst p95.

| Graph | TypeScript engine, new process | Oracle, new process, all of it | Target p95 | Both in a running process |
|---|---|---|---|---|
| 1,000 files | 44–51 ms, p95 86 | 204–212 ms, p95 231 | 500 ms | 2 and 5–7 ms |
| 10,000 files | 85–89 ms, p95 105 | 246–250 ms, p95 279 | 2 s | 26–28 and 23–24 ms |
| 100,000 files | 628–659 ms, p95 849 | 599–627 ms, p95 674 | 10 s | 518–621 and 258–300 ms |

About 150 ms of each new process are macOS inspecting a program that it has not seen, once for each run of the command.

| Target | Limit | Measured | |
|---|---|---|---|
| Disabled: `architecture validate`, median and p95 | +5 %, +10 % | 1,696 → 1,684 ms, 1,856 → 1,837 ms | met |
| Disabled: `hygiene validate` | the same | 1,521 → 1,511 ms, 1,747 → 1,547 ms | met |
| Disabled: `--version` | +10 ms, +25 ms | 54.4 → 55.8 ms, 57.8 → 57.5 ms | met |
| Disabled: memory | +5 % or 5 MiB | 613 → 618, 368 → 379, 53 → 55 MiB | met |
| Bounded models, p95 | 10 s | at most 188 ms | met |
| Memory at 100,000 files, host and engine | 512 MiB | 669 and 44 MiB | **missed** |
| Studio: opening an answer, p95 | 100 ms | 17 ms in WebKit, 12 ms in Chromium | met |
| Curated faults found, false alarms | all, none | all, none | met |

The memory target could not be met beside this host: the existing engine alone takes 570 MiB for the same graph. The engine
itself needs 44.

## Reviewed

Two sessions of a model, which did not write the change, reviewed `34eeb263`. One judged the oracle from the public rules alone,
without the TypeScript engine: 71 cases by hand and 1,200 random graphs against its own code. The other looked for false proofs.

| Found | Now |
|---|---|
| the lifecycle model forbade a second delivery that the code makes, so its proof hid a way | newer work can be delivered; the property is that no write is repeated while one is unresolved |
| a launch was one step in the model and is two in the code | a model of its own, with a counterexample |
| `reconcile` completes over other work as well as `recover` | in the model and in the conformance tests |
| imports of files that no analyzer lists were dropped in silence, and the answer was `proved` | they count; an importer that is not listed is a gap |
| partial facts, unsupported syntax, odd roots and rules that only warn were not named | gaps, refusals or "not covered" |
| a graph with nothing to judge was `proved` | `inconclusive` |
| an answer to another question of the same model was believed, and one that contradicted itself | it must name the question, and is checked |
| ending the command left the engine running | a signal ends it, tested with a real process |
| `HOME` could choose the settings, and `..name` counted as outside | the system's home; compared by folder |
| an operator's reason outlived its candidate in the model | it is given again for each run |

Not changed: leaving out `fencing`, `launch-grant` or `concurrency` breaks a property that repeats the guard, so it shows that
the guard is there and not what harm follows. The page on the [models](../reference/verification-models.md) says so.

## Limitations

- **A proof is about a model.** The models were written by reading the code, and one of the first ones was wrong. The conformance
  tests cover the guards of the policy model and both former counterexamples, not every step of the dispatcher.
- **A small window stays at the start of an agent.** Between the renewed lease and the recorded process one exists for a moment.
  OpenCode has its task among its arguments, so it could begin before it is killed.
- **The corrections to the four fixes** were tested, and not reviewed again.
- **No sandbox.** That the engine reaches no file or network is its compiler's promise.
- **Not over MCP, and no required mode.** An owner can put the command among `validation.commands`.
- **Studio only shows a report.** Its CLI is the published one, which does not have the command yet. It was tested in WebKit and
  Chromium, not in the packaged window.
- **Go is refused**, and so is a repository with Go files; no polyglot consumer was measured. Not run on Linux x86-64: the optional
  workflow does that when it is started.
- **Prepared, not published.** This change versions `@comforge/validation` 0.8.0, `@comforge/dispatch` 0.10.0,
  `@comforge/verification` 0.1.0, `@comforge/cli` 0.30.0 and `@comforge/mcp` 0.23.2. `@comforge/verification` does not exist
  on npm yet: the owner publishes its first version by hand.
- The reviewers were sessions of a model, not people.

Raw samples: [`evidence/verification-001/`](../../evidence/verification-001/README.md). Why it is built this way:
[decision 0018](../decisions/0018-optional-verification-engine.md).
