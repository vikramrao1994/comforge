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
processor time has [one thing left open](#the-busy-host).

**Revision R1** then made every screen recommend at most one thing, let a person go through findings and
waiting jobs one at a time, and keep unfinished work across a reload: [below](#revision-r1-one-next-step).
**Revision R2** changed only motion: a changed state is legible in 83 ms instead of 400 [(below)](#revision-r2-motion).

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

In some idle runs the application's native process, not the engine, used 1.2 % of a core instead of 0.05 %,
evenly and to the end. It happened in 6 of 62 runs of the new code, with and without the entitlement, and in 0 of 17 runs of 0.1.11.
In the last 20, ten of them of revision R2, it did not happen.

A sample of one such run ([`busy-host.txt`](../../evidence/studio-experience-001/raw/r1/busy-host.txt)) shows where the time
goes: the display link of WebKit, the thread that tells a page when the screen is redrawn, goes on for a page
that draws nothing. The page's own process used no time, and no timer of Studio's was running. **What leaves it
on is not known.** 0 of 17 against 6 of 62 can be chance (22 %); the new window's first drawing is a possible
trigger. The cost is about 1 % of a core until the window is closed. Every idle mean here includes such runs.

## Against the budgets

| Id | Target | Measured, A → C | Outcome |
|---|---|---|---|
| UX1 | ≤ 3 steps to a first audit | 5 → 2 | PASS |
| UX2 | ≥ 25 % fewer avoidable actions | −60 %; draft −67 % | PASS |
| UX3 | first feedback p50 ≤ 100 ms | click to paint 32 → 32 ms | PASS |
| UX4 | cached navigation p95 ≤ 50 ms | 20 → 22 ms | PASS |
| UX5 | change to paint ≤ 100 / 250 ms | 92 / 121 → 79 / 112 ms | PASS |
| UX6 | frames ≤ 16.7, p95 ≤ 33.3 ms | 17, p95 23 → 17, p95 23; over 33 ms 11 → 11 of 593 | PASS |
| UX7 | ≤ 5 % regression of assets, start, idle | first script and style 665,553 → 687,581 bytes (+3.3 %; 696,437 and +4.6 % with R1; 698,626 and +4.97 % with R2); first data 749 → 601 ms | PASS |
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

## Revision R1: one next step

The revision (comment of 24 December on issue #223) asks for less to decide and less to hold in mind, on every
screen, and names people with ADHD among those it should serve. **No person took part.** What follows counts
the interface; it shows no benefit to anyone's attention, and no clinical one.

A typed vocabulary (`ui/blocks.ts`) gives a block its role, its state, at most one primary action, why that
cannot be pressed and why it may be out of date. Ten recorded states have ten glyphs beside their words. The
first of what waits, else an unfinished draft, stands above the overview's list.

| Over synthetic data, 1280 × 800 | Before (`85231343`) | Revision |
|---|---|---|
| Solid buttons on the busiest overview | 10 | **1** |
| Screens with more than one, of 34 | 6 | **0** |
| Words on the busy overview / on an ordinary one | 344 / 78 | 297 / **91** |
| Governance: words, buttons, height | 730, 51, 3,404 px | **467, 32, 1,947 px** |
| Five findings read | 4 presses, 242 words on screen | **5** presses, 112 words, no scrolling |
| An edited draft after the window reloads | lost | **there, no press** |
| Reaching the policy editor | on the page, in 2,676 px of scrolling | **1 press** |
| First findings; finding to a draft | 2; 1 | 2; 1 |
| Press to drawn, median | 62 to 82 ms | 62 to 83 ms |

Not improved, and said so: an ordinary overview has more words, reading five findings one by one takes a press
more, and so does a policy edit. The target of 25 % fewer decisions is met where screens were complex (the
busy overview, governance) and not claimed elsewhere. Method and samples:
[`revision-journey.jsonl`](../../evidence/studio-experience-001/raw/r1/revision-journey.jsonl); the screens one by one:
[`r1-screens.csv`](../../evidence/studio-experience-001/r1-screens.csv).

### Every kind of screen

| Family | Blocks | Its one action | One at a time |
|---|---|---|---|
| Overview, inbox | attention, status, handoff | what waits first; else the draft; else start | yes |
| Workflows, executions | status, attention | none: rows open | from the overview |
| Job, question, handoff | status, decision, evidence, handoff | the job's own next step | not needed: one job |
| Approval | decision, evidence | approve, confirmed natively | not needed |
| Repositories, setup | action, status, recovery | the first repository that waits; else a folder | no |
| Workspace | action or status, status | audit, findings or setup; none when nothing is open | no |
| Health | status, progress, evidence | audit, or draft, or the open panel's | yes |
| Governance | status, evidence, decision | preview the setup, or the policy being edited | no: a list with its inspector |
| Architecture, readiness, capabilities, automation | relationship, evidence, status | none, or the one that resolves | no |
| Knowledge, files | evidence | search; open the pull request | no |
| Specification | action, evidence, decision | review the publication | no: one draft |
| Settings, updates | decision, status | the update offered, if one is | no |
| Palette | action | places only | leads to both |

### Performance and the entitlement at the revised head

C is the code before the revision, F the revised head `963d4654`, both with `allow-jit`. D and E are the revision
without its last change, which only split the first script: D with the entitlement, E without. Start and
change of screen are C against F, the rest of the first table C against D.

| Median (n a side) | Before | Revision |
|---|---|---|
| First script and stylesheet | 687,581 bytes | 696,437 (+4.6 % on 0.1.11, budget 5 %) |
| Start to first data (40) | 598 ms | 590 ms |
| Cached change of screen, p95 (90) | 22 ms | 22 ms |
| Change to paint, p50 / p95 (30) | 79 / 154 ms | 81 / 121 ms |
| Click to paint, p50 / p95 (80) | 32 / 43 ms | 33 / 51 ms |
| Frames over 33 ms while navigating | 14 of 586 | 11 of 591 |
| Memory after 200 changes of screen and a rest (2) | 252, 245 MiB | 258, 250 MiB |
| Idle, a run without the busy host | 0.13 % (3) | 0.13 % (14) |

| E → D (n a side) | Without | With `allow-jit` |
|---|---|---|
| Quick audit of this repository (5) | 29.3 s | **4.3 s** |
| `status` / 200 events (150) | 27.1 / 21.8 ms | **18.5 / 12.2 ms** |
| Idle, whole application (2; 16, two of them busy) | 1.62 % | **0.14 %** |
| Engine footprint after an audit and a picture (5) | 162 MiB | **663 MiB** |

A browser tab of the person's used one core during most of this; builds alternated, so both sides had it.

## Revision R2: motion

The second revision asks for motion only: no layout, content, command or signing change. Compared are the head
of R1 (`5b683a4e`) and `ec66508b`.

**The audit found more to remove than to add.** Every duration was already a token, there were no keyframes and no
loop. But a status left before the new one came, so a change was unreadable for 0.4 s; shadows and a width were
animated; and rows travelled, with their buttons, when a list changed.

| Median (p95), WebKit, over synthetic data | R1 | R2 |
|---|---|---|
| A job's new state, legible (24) | 400 (467) ms | **83 (143) ms** |
| A new screen (12) | 88 (1,816) ms | **47 (57) ms** |
| A tab's panel (12) | 136 (1,873) ms | **95 (109) ms** |
| The next finding, one at a time (12) | 4 (8) ms, without a movement | 36 (47) ms |

Legible is the first frame at half opacity. Chromium agrees: 379 to 68 ms for a state. Frames took 17 ms at the
median in both; while a state changed in WebKit, 17 and then 20 were longer than 33 ms. The directional step costs
32 ms; steps closer together than 300 ms have none. Samples:
[`legible.jsonl`](../../evidence/studio-experience-001/raw/r2/legible.jsonl).

| Surface, source | Before | Now | Set off by | Interrupted; reduced |
|---|---|---|---|---|
| Status, lane and setup stage: `StatusTag`, `StageLane`, `FlowStepper` | out, then in, 240 ms each; the stepper nothing | new one at once, settles in 160 ms; a stop, a warning and what a load brings are there whole | a recorded state whose words change | the last one wins, one on screen; instant |
| Screens and panels: `.view`, `.panel` | 160 ms; two panels waited for the old one | 160 ms, none waits | the person's choice | the old one is gone; instant |
| Tab mark, chosen domain: `.tabs`, `.graph-node` | animated shadow | opacity of a drawn mark, 160 ms | the person's choice | reverses from where it is; instant |
| Imports: `.graph-line` | opacity, colour at once | both, 160 ms | the chosen domain | reverses; instant |
| Rows: `.list` | came in on any change, travelled, and left late | only a job that was not there comes in, 240 ms, at most five at once; none travels; a leaving one is gone | a new record | in place at once; instant |
| Findings and activity: `.arrive` | a ring of shadow, 520 ms | a line at the edge that fades, 520 ms | an audit watched to its end; a new event | once; instant |
| Next step on the overview | none | comes in, 160 ms, when another job becomes the first | a new record, never the first read; held while in use | instant |
| One at a time: `.step` | none | 6 px from the side of the way, 160 ms | next, previous | none when quick; none on Escape; instant |
| Folded parts: `.fold` | the arrow turns | the same: a movement of the content was tried and removed, because WebKit never played it | opening | instant |
| Buttons: `.chip` | 160 ms | 100 ms | a press | instant |
| Agent's face and badge | face 240 ms | the badge's colour too, 160 ms | the recorded state | one change; instant |
| Audit progress bar | width glided | at once | a recorded check | not needed |
| Command palette | 160 ms | at once | a key | not needed |
| Profile cards | animated shadow | at once | a choice | not needed |

Left without motion on purpose: errors, warnings, refusals, unknown outcomes and authorization, which are there
at once; typing; refreshes; the specification editor; the files viewer's pages; a first audit, which gets its
findings' arrival and no celebration. The toast after a copy or a saved change was there and stays.

With reduced motion the first frame used to be empty; now it is the last one, overlays included.

The packaged application, F (R1) against G (R2 at `b5fca1c7`; the head after it only merges style rules):

| Median, or p50 / p95 (n a side) | R1 | R2 |
|---|---|---|
| Click to paint (80) | 32 / 44 ms | 35 / 44 ms |
| Change to paint (30) | 98 / 214 ms | 91 / 144 ms |
| Cached change of screen (90) | 16 / 21 ms | 16 / 23 ms |
| Frames while navigating (588; 589) | 16 / 24 ms, 13 over 33 ms | 17 / 21 ms, 15 over 33 ms |
| Frames while scrolling 100 jobs (598; 599) | 17 / 19 ms, 2 over 33 ms | 17 / 19 ms, 2 over 33 ms |
| Start to first data (40) | 630 ms | 658 ms; the interval of the difference is −41 to +133 |
| Idle processor, a core (10) | 0.16 % | 0.13 % |
| Memory after 200 changes of screen and a rest (2) | 258, 258 MiB | 258, 258 MiB |
| First script and stylesheet | 696,437 bytes | 698,626 (+4.97 % on 0.1.11, budget 5 %) |

The engine and its entitlement are the same files: a quick audit takes 4.5 s and the footprint after it is 678 MiB.
Frames were measured on one display at 60 Hz. The paired recordings are of a browser over synthetic data; **the packaged
window was measured and not recorded.** Clicks in Playwright's WebKit do not land on this Mac, so there it was driven by
the keyboard.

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

**Of revision R1**, again two blind subagents, at `f7f11040`. *Interface* (3 high, 9 medium, 9 low): "Nothing needs
doing here" was said while a job waited; a refresh could turn the overview's button into another job's under the
person's finger; and the place in the list moved on while a draft of one finding was open. Also focus that fell to
the page, a screen reader that heard a number without the name, and an edited policy folded away without a word. All
21 were changed, the high and most medium ones with
[tests](../../apps/desktop/ui/test/revision1.test.ts). Closing an edited draft still asks nothing. *Security and
performance* (1 medium, 3 low): no way past the folder check and no write that repeats. Its medium point, that the
check names only what the pinned engine can be made to run today, is now a native test: hooks, aliases, pagers, diff
drivers, credential helpers and signature programs are planted, and no read runs one.

**Of revision R2**, one blind subagent at `8a59073c`, in both engines (2 high, 4 medium, 3 low). A refresh could take
the focus from the overview's button, errors and unknown outcomes still faded in, rows that had only moved played as
new, a leaving row stood beside its new self for a frame or two, and the fold's movement never ran in WebKit. All were
changed, with [tests](../../apps/desktop/e2e/revision2.spec.ts). At rest it found one difference between the versions in
23 screens, both schemes and both sizes: a chosen domain without imports now shows that it is chosen. That stays. It did
not watch the recordings or run the packaged application.

**Found after both**, from a time that made no sense: opening Architecture ran the `cargo` of a toolchain that
a folder's `rust-toolchain.toml` names by path. Studio refuses such folders, unless the repository is routed.
Both causes are in the published packages and are proposed as changes of their own; the CLI has them still.

## Tests

| Suite | Result |
|---|---|
| Window components and projections | 524 passed |
| Engine bridge, packaging and signing | 91 passed |
| Native, over the real pinned engine | 143 passed; `clippy` and `fmt` clean |
| WebKit and Chromium: accessibility rules in both schemes, keyboard, 760 × 560, one action a screen, motion | 402 passed |
| Packaged 0.1.12 at the revised head: smoke test with a launch; disk image and update archive inspected | passed |
| Update rehearsal from 0.1.11 | 15 of 15 |

CI's first run on this change failed one signing test: a runtime without the entitlement compiled on GitHub's
hosted runner, which does not enforce the rule. The test now asks whether the machine does, and the release
rests on the entitlements that are listed, not on whether the runtime compiled.

One window test failed once while browsers ran beside it. It passed 5 of 5 alone and 6 of 6 under load; the
cause is not known.

## Release

Studio 0.1.12 was published on 25 December 2026 from `bfd103a6`, the merge of #225, as
[`desktop/v0.1.12`](https://github.com/vikramrao1994/comforge/releases/tag/desktop%2Fv0.1.12): a pre-release,
signed ad hoc and not notarized, as before. Its installers were downloaded and match the release record and
both checksum files; the tag and all 13 public files were confirmed without a credential. The release's check of
the installed image lists `allow-jit` on `comforge-runtime` and no entitlement on the application. The record is
`releases/desktop/0.1.12.json`; the update feed follows it.

The website's Studio page now starts with a repository, as the window does. Its 24 captures and its tour are
of 0.1.12. The captures of the first screen, GitHub sign-in and remote connections were dropped to stay within
the 2 MB budget. The tour shows the dispatcher's journey only, not the new repository screens.

## Owner decisions

1. **The entitlement.** Merging gives the shipped runtime an exception to the hardened runtime: memory that is
   written and then executed. A fault in Bun becomes easier to exploit in that one process.
2. **Its memory**, up to four times as much in the audit process after a large audit.
3. **The busy host**: accept about 1 % of a core in some runs, now traced to WebKit, or hold the release for its
   trigger.
4. **The two package fixes**: when to release them.
5. **The presses R1 adds**: one to reach the policy editor, one to read five findings one by one.

## Limitations

- One machine, one system. Linux was not measured; it is built, tested and smoke-tested in CI.
- Not verified: a Developer ID signature or a notarization with this entitlement, a person using a screen
  reader, a 24-hour soak, a deep audit with a live agent (unchanged since [#216](repo-health-001.md)), 100 MB
  previews, the updater's own processor time, any person using the revisions, and a recording of the packaged window's motion.
- Two launches a side for frames and memory, three for navigation: enough to see a large regression only.
- Journeys, browser tests and pictures use synthetic data. The native test runs the real engine on a small
  repository without a window.
- Studio does not run a repository's own tests: no published command does so outside an initiative.

## Reproduce

From `apps/desktop`; a measuring build is
`bunx tauri build --bundles app --features proof --config '{"identifier":"dev.comforge.studio.perf"}'`:

```sh
bun engine/test/perf-seed.ts /tmp/std 3 100 125
bun scripts/perf.ts together --state /tmp/std --builds A=<exe>,B=<exe>,C=<exe> --out idle.jsonl
bun scripts/perf.ts runtime --state /tmp/std --builds B=<exe>,C=<exe> --out runtime.jsonl --repository <dir>
bun scripts/perf.ts display --state /tmp/std --base <exe> --head <exe> --out display.jsonl --launches 2 --walk 200
DESKTOP_JOURNEY=<file> JOURNEY_BUILDS=before=<url>,after=<url> bunx playwright test /journey --project=chromium
DESKTOP_JOURNEY=<file> JOURNEY_BUILDS=r0=<url>,r1=<url> bunx playwright test revision-journey --project=chromium
```

None of this runs in CI or is part of the application.
