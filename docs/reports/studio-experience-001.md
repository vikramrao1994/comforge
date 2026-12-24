# Studio experience 001: a repository first, and an engine that compiles again (issue #223)

Comforge Studio 0.1.11 opened on the setup of a dispatcher. A person who wanted to look at a repository had
to sign in to GitHub, route it and save a configuration first, though none of that is needed to audit it.
This change makes a folder enough, shows a repository's rules and imports in the window, and gives the
bundled engine its compiler back.

**Result.** From nothing configured, a first audit's findings take 2 actions instead of 5 (7 when signed out
of GitHub), and a finding becomes a draft in 1 instead of 3. With one signing entitlement on the bundled
runtime alone, the idle application uses 0.37 % of a core instead of 1.63 % (means of five runs), and a quick
audit of this repository takes 4.3 s instead of 28.7 s. **The price is memory**: after that audit and a
dependency picture the engine process holds 659 MiB instead of 155, until it ends a minute later. Idle
processor time has [one thing left unexplained](#the-busy-host).

Specification: issue #223 (digest `aeeff28a…`) and its five input artifacts, pulled and verified by SHA-256.
Raw samples, the full table and the environment:
[`evidence/studio-experience-001/`](../../evidence/studio-experience-001/README.md).

## Builds and method

| Name | Application code | Runtime's entitlements |
|---|---|---|
| A | `0eecd306`: Studio 0.1.11 as merged | none |
| B | `443bf31d`: this change | none |
| C | the same bundle as B, runtime signed again | `allow-jit` |

A against B is the interface, B against C the entitlement. All three are packaged release builds with the
same probe, which no release has. One machine: Apple M2 Pro, 16 GiB, macOS 26.5.1, mains power, display on.
The state is synthetic: 3 repositories, 100 jobs, 10,000 events. In each idle block all three ran in the same
five minutes, another one started first each time. The person was at the computer during some of the runs.
Two later commits refuse certain folders and change no measured path.

## A repository without the dispatcher

```mermaid
flowchart LR
  accTitle: The first start, and from a finding to work
  accDescr: A chosen folder is audited in one step with no account. A finding is copied as evidence or drafted. A draft is copied as a prompt, which starts nothing, or, for a routed repository, published after a native confirmation and dispatched after a separate approval.
  F[Choose a folder] --> W[Workspace: one next step]
  W --> Q[Quick audit] --> I[Finding and its lines]
  I --> C[Copy evidence]
  I --> D[Draft, edited here]
  D --> P[Copy prompt: starts nothing]
  D --> R{Routed to GitHub?}
  R -- no --> K[Kept on this computer]
  R -- yes --> S[Published after a native confirmation]
  S --> A[Dispatched after a separate approval]
```

| Actions in the window | 0.1.11 | This change |
|---|---|---|
| Start to first findings, signed in to GitHub | 5 | **2** |
| The same, signed out | 7 | **2** |
| Finding to a draft that can be edited | 3 | **1** (2 for another finding than the first) |

Counted by a script that presses each button in both builds, over synthetic data in Chromium
([`journey.jsonl`](../../evidence/studio-experience-001/raw/journey.jsonl)); a blind reviewer counted 5 and 2 for
the first journey, and 2 for the old draft journey, because it did not open the finding first. The native
folder dialog is not counted; required confirmations fell from one or two to none, because a local audit
writes nothing.

What each task shows, and where that comes from:

| Task | From the pinned engine | What it does not claim |
|---|---|---|
| Health | `audit plan`, `run`, `list`, `status`, `report`, `compare`, `draft`, `handoff` | progress between two records; health where a check or a file was left out |
| Governance | the four policy files, and blob ids of the folder, `HEAD` and the fetched base | that a rule is enforced, unless a validation command names its engine |
| Architecture | `architecture plan`: the counted matrix, coverage and findings | an import nobody counted; completeness when one could not be resolved |
| Knowledge | `knowledge status`, `search`, `get` | that a section may be cited when the index is old |
| Validation | the declared commands; readiness for a routed repository | that a command passes: Studio does not run it |
| Capabilities | `doctor`'s onboarding report, `dispatch capabilities` | that a configured capability isolates anything |

An audit's category is waiting, checking, findings, checked, healthy, partly checked, incomplete, cancelled,
not checked, not applicable or without a report. Only "healthy" is green, and it needs every check that
applies and every file each expected to read. Motion follows the specification's matrix with the three
existing tokens: a state changes in place only when its words change, and the findings of an audit that was
watched to its end arrive once.

## The runtime's one entitlement

`allow-jit` alone was enough: with it the pinned Bun 1.4.1 works as with its publisher's five entitlements.
How it is scoped, checked and refused: [decision 0016](../decisions/0016-desktop-release-and-updates.md#amendment-223-the-runtimes-one-entitlement).

| Signed code in the bundle | 0.1.11 | This change |
|---|---|---|
| `Contents/MacOS/comforge-desktop` | hardened, no entitlement | the same |
| `Contents/MacOS/comforge-runtime` | hardened, no entitlement | hardened, `com.apple.security.cs.allow-jit` |

| B → C, median (n a side) | Without | With `allow-jit` |
|---|---|---|
| Idle, whole application, mean of a core (5 × 5 min) | 1.63 % | **0.37 %** |
| Quick audit of this repository, nothing cached (5) | 28.7 s | **4.3 s** |
| The same, processor time | 31.0 s | **6.3 s** |
| Architecture, processor time (5) | 17.0 s | **2.3 s** |
| `status` / 200 events (150) | 26.9 / 21.5 ms | **18.0 / 11.7 ms** |
| Offline `doctor` (5) | 322 ms | 278 ms, within the spread |
| Engine footprint after an audit and a picture (5) | 155 MiB | **659 MiB** |
| Whole application, idle footprint (5) | 173 MiB | 181 MiB |

The elapsed time of the architecture row is not given: most of it was rustup under the measurement's empty
home directory. The blind reviewer measured the entitlement on its own with a smaller repository: 2.1 to
1.5 s for an audit, engine idle 1.4 to 0.4 %, footprint 88 to 165 MiB. The gain and the memory both grow
with the source.

### The busy host

In 1 of C's 5 idle runs the application's native process, not the engine, used 1.2 % of a core instead of
0.05 %, evenly and to the end; that run was 1.26 % as a whole. It happened again in 1 of 5 more runs of C and
1 of 5 of B, so the entitlement is not the cause. It never happened in 5 runs of A, nor in 70 copies of A and
C started outside this harness to catch it, 24 of them in the same network sandbox. No stack was captured.
**This change cannot be ruled out as the cause.** The mean of C includes that run.

## Against the budgets

| Id | Target | Measured, A → C | Outcome |
|---|---|---|---|
| UX1 | ≤ 3 steps to a first audit | 5 → 2 | PASS |
| UX2 | ≥ 25 % fewer avoidable actions | −60 %; draft −67 % | PASS |
| UX3 | first feedback p50 ≤ 100 ms | click to paint 32 → 32 ms | PASS |
| UX4 | cached navigation p95 ≤ 50 ms | 20 → 22 ms | PASS |
| UX5 | change to paint ≤ 100 / 250 ms | 92 / 121 → 79 / 112 ms | PASS |
| UX6 | frames ≤ 16.7, p95 ≤ 33.3 ms | 17, p95 23 → 17, p95 23; over 33 ms 11 → 11 of 593 | PASS |
| UX7 | ≤ 5 % regression of assets, start, idle | first script and style 665,553 → 687,581 bytes (+3.3 %); first data 749 → 601 ms | PASS |
| UX8 | 200 changes of screen | 227 → 242 MiB after rest (+6 %, the engine), no growth between 40 and 200 | PASS |
| UX9 | quick audit, 2,800 files | 28.7 → 4.3 s | PASS |
| UX10 | works with the dispatcher stopped, no launch | native test over the real engine; window tests | PASS |
| UX11 | rule source and coverage, no claimed enforcement | tests; reviewed | PASS |
| UX12 | no silent widening, no shell | native tests; two holes found and closed below | PASS |
| JIT1 | entitlement on the runtime only | bundle, disk image and update archive checks; ten refusals tested | PASS |
| JIT2 | update and tampering | update from 0.1.11: 15 of 15 cases; three engine and three seal changes noticed | PASS |
| JIT3 | idle ≤ 1 % | mean 0.37 %; one run of five above | PASS, with [the open item](#the-busy-host) |
| JIT4 | gain without unjustified regression | above; memory grows fourfold under the heaviest use | PASS for speed; memory is an owner decision |
| ST1 | 24-hour soak | not run | UNAVAILABLE |
| T1 | all gates and blind reviews | below | PASS |

## Independent reviews

Two blind subagents had the specification and the code or two builds under neutral names, not the reasoning
or the expected gains. They are the same kind of model as the author. They read `a958b68c`.

**Interface and accessibility** (3 high, 14 medium, 13 low). The worst: a draft made from a local folder was
given to the one routed repository, one confirmation from publishing it there. Also an old audit shown as
current for a folder, "never audited" said after a failed read, green for a partly checked category, an audit
forgotten when another repository was opened, edited words lost, and focus that fell to the page. Fixed, with
[tests](../../apps/desktop/ui/test/review223.test.ts) for the high and most medium ones. Left: heading order on
three screens, and a graph line that can pass behind a box.

**Security, correctness and performance** (1 high, 5 medium, 8 low). The high one: searching a folder ran a
program that its Git configuration names, though the window promised that nothing is run. Also a signature
check that accepted a forged team name, an audit and a picture that could end each other, and a layout that
took seconds for a dense graph. Fixed, except that the certificate's password is an argument of Apple's
`security` tool, as in Tauri; a release runs on a machine of its own.

**Found after both**, from a time that made no sense: opening Architecture ran the `cargo` of a toolchain that
a folder's `rust-toolchain.toml` names by path. Studio refuses such folders, unless the repository is routed.
Both causes are in the published packages and are proposed as changes of their own; the CLI has them still.

## Tests

| Suite | Result |
|---|---|
| Window components and projections | 485 passed |
| Engine bridge, packaging and signing | 91 passed |
| Native, over the real pinned engine | 140 passed; `clippy` and `fmt` clean |
| WebKit and Chromium: accessibility rules in both schemes, keyboard, 760 × 560 | 290 passed |
| Packaged 0.1.12: smoke test with a launch; disk image and update archive inspected | passed |
| Update rehearsal from 0.1.11 | 15 of 15 |

CI's first run on this change failed one signing test: a runtime without the entitlement compiled on GitHub's
hosted runner, which does not enforce the rule. The test now asks whether the machine does, and the release
rests on the entitlements that are listed, not on whether the runtime compiled.

One window test failed once while browsers ran beside it. It passed 5 of 5 alone and 6 of 6 under load; the
cause is not known.

## Owner decisions

1. **The entitlement.** Merging gives the shipped runtime an exception to the hardened runtime: memory that is
   written and then executed. A fault in Bun becomes easier to exploit in that one process.
2. **Its memory**, up to four times as much in the audit process after a large audit.
3. **The busy host**: accept it as an open item, or hold the release for it.
4. **The two package fixes**: when to release them.

## Limitations

- One machine, one system. Linux was not measured; it is built, tested and smoke-tested in CI.
- Not verified: a Developer ID signature or a notarization with this entitlement, a person using a screen
  reader, a 24-hour soak, a deep audit with a live agent (unchanged since [#216](repo-health-001.md)), 100 MB
  previews, and the updater's own processor time.
- Two launches a side for frames and memory, three for navigation: enough to see a large regression only.
- Journeys, browser tests and pictures use synthetic data. The native test runs the real engine on a small
  repository without a window.
- Studio does not run a repository's own tests: no published command does so outside an initiative.
- The website's Studio page and captures are made from a published release, so they follow 0.1.12.

## Reproduce

From `apps/desktop`; a measuring build is
`bunx tauri build --bundles app --features proof --config '{"identifier":"dev.comforge.studio.perf"}'`:

```sh
bun engine/test/perf-seed.ts /tmp/std 3 100 125
bun scripts/perf.ts together --state /tmp/std --builds A=<exe>,B=<exe>,C=<exe> --out idle.jsonl
bun scripts/perf.ts runtime --state /tmp/std --builds B=<exe>,C=<exe> --out runtime.jsonl --repository <dir>
bun scripts/perf.ts display --state /tmp/std --base <exe> --head <exe> --out display.jsonl --launches 2 --walk 200
DESKTOP_JOURNEY=<file> JOURNEY_BUILDS=before=<url>,after=<url> bunx playwright test journey --project=chromium
```

None of this runs in CI or is part of the application.
