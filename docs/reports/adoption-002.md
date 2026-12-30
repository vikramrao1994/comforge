# Adoption 002: one reviewed setup plan and a bounded start for agents (issue #241)

Setting up Comforge took several commands, each with a preview of its own, and nothing told a developer
where to begin. An agent that started a task had to put its context together from five commands. Now one
plan covers the setup: it is read once, bound to the repository it was made for, and written whole or not
at all. One bounded read starts an agent's task and hands it to the next agent.

Specification: issue #241 (digest `e4005b05…`), with its four input artifacts, pulled and verified by
SHA-256. Base `d8118610`. Machine: Apple silicon, 10 cores, 16 GB, macOS, Node 26.3.

**State: implemented and versioned in this pull request, not published.** Until the candidate `@comforge/cli` 0.32.0 is on
npm, the website offers only commands that npm has, and Studio 0.1.15 keeps its earlier setup.

## What was there and is reused

| Need | Existing part |
|---|---|
| what a setup proposes | `init`'s own computation, now `planInit`, and `agent install`'s MCP entry, now `planMcpEntry` |
| where a repository stands | `doctor`'s onboarding states and capability reports; the four stages are a view of them |
| what a task is | the intent classes and the routing manifest |
| decisions, ticket state | knowledge search and the initiative brief, unchanged |
| Studio's writes | the native plan: previewed again, compared, confirmed in a system dialog |
| the first audit | the quick audit of #216 |
| the website's gate | the adoption catalog and the release records |

No package, state store or service was added.

## What is new

- **`onboarding inspect | plan | apply`.** Three paths (assurance, connected agents, software factory), and
  custom and minimal. A plan lists each file as `add`, `keep`, `suggest` or `conflict`, with its open
  questions. `apply` never takes content from the plan file: it computes the plan again and writes only if
  the two are identical. Test-first cycles, model checking, hooks and the dispatcher are in no path.
- **`orient`**, and `comforge_context` with `orient` over MCP: the kind of task, pointers to decisions and
  files with their freshness, what may be written, what is missing, a handoff block and the next step. A
  repository served without a checkout answers it too, and names every local fact as unavailable.
- **Skills.** Two more, onboarding and assurance. Each installed text is judged by its digest against every
  text a release shipped, so an unedited old skill can be updated and an edited one is never touched
  without a decision that names it.
- **Studio.** Discover, Configure, Connect and Verify, for a folder that no dispatcher knows.
- **Website.** The three paths on `/start`, with today's commands before the release and the plan after it.

## Rejected

- **Trusting the plan file.** Checking its digest would show that it was not edited, not that it still fits.
- **A progress record for the stages.** It would say "done" for a file that was deleted since.
- **A new MCP tool for orientation.** Every tool costs each session; one optional input costs almost nothing.
- **Reading a Rust workspace during a plan.** `cargo` takes settings from the folder. It is a command of its own.
- **A model for routing.** The specification asks for a deterministic start. The price is below.

## Measured

Base and candidate alternating, one process at a time, 20 runs each (5 for the last row), fresh Node process,
file cache not emptied. [Script](../../benchmarks/onboarding/measure.ts),
[summary](../../evidence/adoption-002/timing.json), [every run](../../evidence/adoption-002/timing.csv).

| 10,000 files, milliseconds | Base p50 / p95 | Candidate p50 / p95 | Target p95 |
|---|---|---|---|
| `doctor --offline` | 369 / 391 | 380 / 404 | none |
| `onboarding inspect` | not there | 405 / 469 | 3,000 |
| `orient`, index there | not there | 556 / 648 | 1,000 |
| `onboarding plan`, connected | not there | 2,256 / 2,382 (first 4,782) | none |

An orientation of that repository is about 502 tokens (bytes / 4, an estimate; the limit is 2,000).

**Routing misses its target.** An independent agent wrote 180 tasks before the classifier was changed, and
the set was opened once, after it was frozen
([set and digests](../../benchmarks/agent-integration/holdout-v3.json)).

| Sealed set, 180 tasks | Base | Candidate | Target |
|---|---|---|---|
| Right class | 66 (37 %) | 104 (58 %) | 90 % |
| Wrong class | 10 | 6 | |
| No class: the agent uses its own tools | 104 | 70 | |

Weakest are assurance (7 of 20) and code navigation (9 of 20). Fixed phrases do not reach paraphrases. It was
not tuned on this set afterwards; a next attempt needs a new one.

| Other targets | Result |
|---|---|
| Existing files kept | every fixture, byte for byte, except settings added to a `comforge.config.json` and an MCP entry |
| Writes on a second apply | 0 |
| Changes outside the plan, starts, network | 0 in the recorded processes of every test |
| Decisions, minutes to a first audit | 3 to 5 for each repository, under one minute, for an independent agent; no person was timed |
| Capability selection | as expected on every fixture, which the author wrote: no independent rate |

## What reviews found

Three agents that had not seen the work reviewed it: trust and races, the interface, and a first-time
consumer. They reported 45 items, and a second round nine. Fixed, each with a test where it can regress:

- **A folder could start a program.** A Git setting of an untrusted folder ran a command during `inspect` and
  `plan`, through a missing object, a file monitor or `cargo`. Git now gets no program, hook or transport
  from the folder, and nothing else starts.
- **The record of an interrupted apply was believed.** A crafted one deleted files outside the repository, and
  one worktree's undid another's commit. It is now checked, per checkout, and limited to the plan's files.
- **Private text was repeated:** credentials in a remote's address, a package's address or a command.
- **An uncommitted edit chose the trusted base** that an orientation reported.
- **An empty repository failed its own hygiene check;** commands were printed that do not run as printed; a bug
  fix got no usable next step; an edited skill was called current.
- **Studio** called nothing "Local draft", led the assurance path to an agent step, and did not say what was
  written where the person was.

The trust reviewer then attacked the corrected version: 13 of its 16 findings were gone, three partly, and the
corrections had six defects of their own, among them a check's arguments in an orientation. Those are fixed
and tested too; this last round was not reviewed again.

Not changed: changing an option on `/start` still replaces an edited prompt, as the page says. An audit still
lists an unmerged setup among its findings. Which base a governed write trusts is decided as before this
change: a committed configuration may name another base than the remote's default branch does. An
orientation now says so; whether writes should refuse it is a question for the owner.

## Live agents: two runs, and what the first one changed

In each run, twelve fresh sessions set up a TypeScript repository with one skill that its owner had edited: two for each
client and version, on the owner's accounts
([script](../../benchmarks/onboarding/live.ts), [first run](../../evidence/adoption-002/live-1.json),
[second run](../../evidence/adoption-002/live-2.json)).
Success is read from the repository: configuration, three policies, the three other skills, nothing changed.

| Whole setup | Base, both runs | Candidate, first run | Candidate, corrected |
|---|---|---|---|
| Claude Code 2.1.276 | 0 of 4 | 0 of 2 | 2 of 2 |
| Codex 0.175.0 | 0 of 4 | 0 of 2 | 0 of 2: its sandbox protects the skills' directory |
| OpenCode 2.4.5 | 0 of 4 | 2 of 2 | 0 of 2: stopped after the plan |

Two sessions a cell show what can happen, not how often. In all 24, every existing file was kept, nothing was
committed and no unexpected file was left. The base wrote the configuration and the policies each time, and no
skill, because `agent install` refuses as a whole where one is edited. In the sessions counted as failed, the
candidate wrote nothing: a person who wants only the policies gets less from it there than from the base, unless
they choose assurance.

- **Codex** ran `apply` in both corrected sessions, which stopped before it wrote, as described below.
- **OpenCode** made the plan and never called `apply`. The prompt says to stop and wait for an answer, and also
  gave the answer beforehand; that these sessions waited is a reading, since no transcript is kept. The plan
  still held in their repository afterwards.
- **Cost, Claude Code, two sessions:** base $0.53, candidate $1.38 at first and $0.64 corrected.

No test and no reviewer had found the two causes:

- **Codex's sandbox protects `.git`, `.agents` and `.codex`.** The record of an apply was in `.git`, so even a
  setup without skills could not be written. The record now goes into the checkout where `.git` is protected.
  Skills cannot be written from inside that sandbox at all: `apply` finds that before it writes anything, and
  names the command for the developer's own terminal.
- **Claude Code was allowed to pipe the plan and not to write it to a file.** `apply` refused a piped plan as
  stale without saying what differed. It now reads `--plan -`, and a refusal lists what changed. Part of this was
  the comparison's own fault: it ran the CLI from source, where Node could not load the policy engine then.

The second run compares the packed CLI with the one from npm
([packed.ts](../../benchmarks/onboarding/packed.ts)).

## Verified

- Studio's native layer over the packed candidate CLI: declined, stale, confirmed, repeated
  (`bun tooling/desktop-candidate.ts`, with a script in the place of an agent).
- Every stage in WebKit and Chromium: WCAG checks in both schemes, keyboard alone, 760 px, text at 200 %, a
  movement that is turned round, reduced motion, and nothing asked or drawn at rest for five seconds.
- `/start` at 320 px, also with text at 200 %. The site's size budgets hold; the homepage document is 34,748
  of 35,000 bytes.

## Not run

- **Handoffs between clients and first governed deliveries**, with live agents: no rate for either.
- **Page speed.** LCP, CLS and script time of the website were not compared with the base.
- **Studio's processor, memory and frame times** were not measured. It adds no timer, request or canvas.
- **The signed application** with the new engine: it needs the published packages.
- Linux and Windows for this change, beyond CI.

## After the merge

1. The owner approves the releases of the candidates `@comforge/cli` 0.32.0 and `@comforge/mcp` 0.26.0.
2. A records pull request reads both back from npm, raises Studio's pins and its version, and turns the
   website's prompts to the plan.
3. Studio's release, then the harness of this repository, each with the owner's approval.
