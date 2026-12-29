# Verification 001: an optional model checker beside the checks (issue #232)

Issue #232 asked for an independent look at Comforge's rules: a second engine for the dependency rules, and models of policy
changes and of the dispatcher that are walked to their end, in Blood, an experimental language with a model checker in its library.
It had to stay optional, off by default and without authority, and never to call something proved that is not. A first version
(R0, `4c3ebc7f`) was reviewed by the owner, whose revision R1 asked for a launch without a gap, Go, containment, evidence over
MCP, blind reviews of the final code and all measurements again. This report is about the result of both.

**Result.** `@comforge/verification` and `comforge verification` do that, and nothing changes for whoever does not enable it. The
two dependency engines agree on every graph that both judge, in TypeScript, Rust and Go. The models found two gaps in the real
dispatcher and the work showed two in the checks themselves; all four are closed. **The reviews were worth more than the models:**
they found several ways to a wrong "proved", and faults in the first fixes. Every target that could be measured is met.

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
| Same bytes from the same sources | yes from a clean start, on macOS and on Linux arm64; not with the compiler's cache |
| Age | first published on 12 December 2026, pre-alpha, no promise of compatibility |

The specification named 0.0.23; 0.0.25 was the latest and is pinned.

## What the models say

| Model | Within | Answer | States |
|---|---|---|---|
| `graph-policy/v1` | Comforge's own graph: 599 files, 1,979 imports | proved; both engines agree | |
| `policy-relaxation/v1` | 3 candidates, all modes | proved | 66,048 |
| `dispatcher-lifecycle/v1` | 1 job, 2 workers, 3 attempts | proved | 16,890 |
| `dispatcher-lifecycle/v1` | 2 jobs, 2 workers, 1 attempt | proved | 202,704 |
| `dispatcher-launch/v1` | 1 job, 2 workers, 3 attempts, a launch in five steps | proved | 66,262 |
| `dispatcher-completion/v1` | 1 job, 2 workers, 3 attempts | proved | 18,774 |

**The first models were wrong in just these places.** They took a launch for one step and forbade a second delivery that the code
makes, and so they proved a dispatcher that had both gaps below. A review noticed it; the corrected models then gave the exact
orders of events, which happened in the real dispatcher too.

With any of the 20 guards left out there is a counterexample. **Two jobs with two or three attempts do not fit:** after 8 million
states there were more, and the engine said `inconclusive`. So nothing is said of a retry of one job while another runs, beyond
what the two smaller scopes cover.

## Four gaps, closed

| Gap | Found by | Now |
|---|---|---|
| **A second agent.** A worker that stalled between recording a launch and starting its agent, past its lease, started it beside the one that a retry started | the launch model, once a review had split the launch in it; then in the real dispatcher | the process that is recorded is a gate that can only wait. It becomes the agent after two writes under the lease, and ends by itself when its dispatcher is gone |
| **Completed over other work.** `dispatch recover` and `reconcile` completed a job on an earlier publication and did not look at the checkout, where a newer commit could stay that nobody had checked | the completion model, once a review had let it deliver twice; then in the real dispatcher | both, and automatic recovery, compare the checkout with the published head |
| **Imports of files that no analyzer lists.** An import of JSON, or of a `.js` file beside `.ts` ones, into a forbidden domain passed `comforge architecture` | the oracle beside the existing engine | such a file counts for the domain of its folder |
| **An added domain that lifts a ban** was called `tightened`, so nobody was asked | reading the comparison of policies, then three reviews | every pair of folders is asked for each kind of import, before and after |

The third makes the check stricter: a repository can have findings after the update that it did not have before.

**The launch, tried.** Two dispatchers over one job, with real processes, interrupted at five places in five ways with five kinds
of client: 125 orders for each of Claude Code, Codex and OpenCode, on macOS, on Linux arm64 and as the first process of a
container without an init. Never two clients, never one of an attempt that was over, nothing left running. Without the gate each
of the three series fails.

## Two engines, one graph

Random graphs, every second one of several languages: 1,000 each of seeds 232 and 233 on macOS, 1,000 on Linux arm64 and 2,000 on
Linux x86-64 (emulated), then the 1,000 of seed 232 on a real Linux x86-64 machine. 15 graphs with known faults, and the polyglot reference repository through its real analyzers, clean and
with every border closed. **No disagreement, and every planted fault was found.**

## Reviewed

Three sessions of a model, which had not written the change, reviewed it in roles of their own (launches and recovery; the oracle
and the comparison of policies; trust and evidence), in clones, without reading this report. Each looked three times: at
`eedcc138`, `e2dadc10` and `1d115575`. The second wrote its answers for 106 graphs and a checker of its own before it opened the
code.

| Found, most of it by running it | Now |
|---|---|
| Under Bun, `HOME` chose the settings and so the program | the account's own entry is read |
| The macOS sandbox let the engine read the environment of other processes | these system calls are denied; a hostile program tries them in a test |
| `proved` although an importer was not listed, one import path was excused by another's exception, or files were not those of the commit | gaps or refusals; contents are compared with the commit's own tree |
| Studio and MCP showed forged reports as proofs, and not the same ones | both refuse one shared table of 48 |
| A second signal, or a kill, left the engine or its copy | ended and tidied |
| An owner's command that had looked at a job wrote over what happened meanwhile, up to a second agent | it writes only what it looked at |
| A living agent could count as dead when `ps` failed or the time zone changed | what cannot be asked counts as running; Linux uses the kernel's own count |
| **The fixes themselves:** a client that could not start spent a launch, and in a container without an init a job was blocked for good | both closed, each with a test |

In the last round nobody had a serious finding left but one, which two of them found on their own: a config that the policy names, or
a source that is missing on disk, was no part of the comparison. **That fix, and a change of where copies of the engine are kept
(`186ad7f9`), were tested and not reviewed again.** The reviewers' last numbers: 4,500 random graphs without a wrong proof and
36,000 random pairs of policies without a lifted ban called stricter.

## Contained

| System | How | A hostile program gets |
|---|---|---|
| macOS | the system's sandbox | no file but the system's libraries, no network, no other program, no sight of other processes |
| Linux with `bwrap` and namespaces | bubblewrap, with only the loader and the C library | the same |
| Linux without, such as most containers | nothing | what your user can. Every report then says `none` |

There is no mode that calls itself enforced. The setting in a repository can switch on the engine that the owner named, and nothing
else.

## Measured

Apple M2 Pro, macOS 26.5.1, Bun 1.4.1. `main` (`a84ac71c`), R0 and the final code (`186ad7f9`) in turn over the same files, 20
samples after 3. Median of the five profiles, lowest to highest, and the worst p95.

| Graph | Oracle, new process: R0 | Now | Target p95 | Existing engine, `main` and now |
|---|---|---|---|---|
| 1,000 files | 214–219 ms, p95 266 | 219–226 ms, p95 254 | 500 ms | p95 70 and 73 ms |
| 10,000 files | 261–286 ms, p95 357 | 252–280 ms, p95 374 | 2 s | p95 145 and 130 ms |
| 100,000 files | 583–611 ms, p95 772 | 470–491 ms, p95 538 | 10 s | p95 945 and 809 ms |
| 100,000 files, in a running process | 229–249 ms | 148–166 ms | | 465–498 and 457–486 ms |

| Target | Limit | Measured | |
|---|---|---|---|
| Memory at 100,000 files, all processes at one moment | 512 MiB | at most 402 (R0: 625); the engine alone 44 | met |
| Disabled: `architecture validate`, median and p95 | +5 %, +10 % | 1,709 → 1,682 ms, 1,901 → 1,782 ms | met |
| Disabled: `hygiene validate` | the same | 1,557 → 1,518 ms, 1,622 → 1,726 ms | met |
| Disabled: `--version` | +10 ms, +25 ms | 55.0 → 55.8 ms, 57.2 → 57.8 ms | met |
| Disabled: memory | +5 % or 5 MiB | 539 → 546, 345 → 345, 52 → 52 MiB | met |
| Bounded models, p95 | 10 s | at most 195 ms | met |
| Launch of a client, and its end after a cancel, p95 | +100 ms | 32 → 19 ms, 3 → 2 ms; the median launch takes 4 ms more | met |
| Processes left behind | none | none | met |
| Studio, packaged: opening an answer, worst of 40 | 100 ms | 11 ms; a step of the way at most 21 ms | met |

The whole command, with the real analyzers: Comforge itself 2.1 s in the median, p95 3.0 (`architecture validate` alone 1.7 and 1.9); the polyglot
reference 0.55 s, p95 0.61 (0.29 and 0.31).

About 150 ms of each new process are macOS inspecting the copy of the engine. A first series at `25121530` showed 395 ms instead
of 210 at 1,000 files, because the search for old copies listed a temporary folder with 256,877 entries; they have a folder of
their own now. It also had some cancels of up to a second in the minute after the engine had been built, which 300 later ones
did not have. Both series are in the evidence.

## Limitations

- **A proof is about a model.** The models were written by reading the code, and the first ones were wrong where it mattered. The conformance tests
  cover the guards of the policy model and the two former counterexamples, not every step of the dispatcher.
- **What is left at a launch.** A worker that stalls between the last look at its lease and the release starts an agent that is
  recorded, alone and with a result that is refused. The next heartbeat ends it, a third of the lease later.
- **An older dispatcher on the same ledger** takes an agent that this version started for ended. Stop every dispatcher, and let no
  agent run, before you update.
- **On Linux x86-64 the engine ran without containment**, first in an emulator with an engine built on arm64, then on a real
  machine: on 29 December 2026 the [optional workflow](https://github.com/vikramrao1994/comforge/actions/runs/52530562934) built
  the engine there from the pinned compiler, at `57ea3904`. The models held, each removed guard broke its property, and both
  engines agreed on 1,000 graphs of seed 232. That machine offers no containment that works, so its test was skipped.
- **Studio does not run the engine.** Studio 0.1.14 carries CLI 0.30.0, which has the command, but only opens the files
  it writes: tried in the packaged application with real ones, ready, off, missing, proved, inconclusive, cancelled, of another
  commit, a counterexample and a broken file. How long its first view takes was not measured against the version before.
- **A killed command** (`SIGKILL`) leaves its engine until the walk ends.
- **A forged report that is consistent cannot be told.** Both readers say that a file claims it.
- **Not over MCP, and no required mode.** An owner can put the command among `validation.commands`.
- **Blood was not needed for this.** The models are small, at most 202,704 states. An established checker, or a plain search in
  TypeScript, could probably have found the same two orders without a young compiler to pin and a program to contain. What helped
  was a complete walk, and a second engine written apart from the first.
- **No person has tried it.** The reviewers were sessions of a model, and so was the author.
- **Published on 29 December 2026:** `@comforge/validation` 0.8.0, `@comforge/dispatch` 0.10.0, `@comforge/verification` 0.1.0,
  `@comforge/cli` 0.30.0 and `@comforge/mcp` 0.24.0. Each was read back from npm: its files are those of its release tag, and
  its provenance names that tag and commit ([records](../../releases/records/)). The optional workflow on a real Linux x86-64
  machine ran only after they were published, and passed.
- **Studio 0.1.14** was published on the same day from `57ea3904`, as a pre-release. Its four public installers match the
  [release record](../../releases/desktop/0.1.14.json) and both checksum files. The website's captures and tour are of it.

Raw samples: [`evidence/verification-001/`](../../evidence/verification-001/README.md). Why it is built this way:
[decision 0018](../decisions/0018-optional-verification-engine.md).
