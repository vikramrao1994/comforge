# Adoption 002: one reviewed setup plan and a bounded start for agents (issue #241)

Setting up Comforge took several commands, each with a preview of its own, and nothing told a developer
where to begin. An agent that started a task had to put its context together from five commands. Now one
plan covers the setup: it is read once, bound to the repository it was made for, and written whole or not
at all. One bounded read starts an agent's task and hands it to the next agent.

Specification: issue #241 (digest `e4005b05…`), with its four input artifacts, and its revision R1. Base
`d8118610`. Machine: Apple silicon, 10 cores, 16 GB, macOS, Node 26.3.

**State: published on 2 January 2027** as `@comforge/cli` 0.32.0 and `@comforge/mcp` 0.26.0. Each was read back from npm: its
files are those of its release tag, and its provenance names that tag and commit ([records](../../releases/records/)). The
website's prompts use the plan from here on, and Studio 0.1.16 carries that CLI.

## Results of revision R1

"Before" is the first candidate of this pull request (`f73d310f`).

| Target of R1 | Before | Now | |
|---|---|---|---|
| Live setup completes, connected agents, 5 sessions each | Claude Code 2 of 2, Codex 0 of 2, OpenCode 0 of 2 | 5 of 5 for each client | met |
| Right kind of task, new sealed set of 180: at least 90 % | 81 (45 %) | 177 (98.3 %) | met |
| Wrong kind: at most 6 | 23 | 1 | met |
| Each kind found: assurance and code navigation at least 85 % | 7 and 9 of 20, earlier set | 20 of 20 each | met |
| Capability choice, independent labels: at least 95 % | 92 % (first labels) | 95.1 % when first scored | met |
| Handoff facts between clients: at least 95 % | not measured | 36 of 36, Claude Code and Codex only | in part |
| First governed delivery with live agents | not measured | not measured | open |
| `inspect`, 10,000 files, p95: at most 3,000 ms | 585 ms | 620 ms | met |
| `orient`, 10,000 files, p95: at most 1,000 ms and 2,000 tokens | 680 ms | 767 ms, about 519 tokens | met |
| Website: at most 5 % slower | | most values; script time and one paint above | in part |
| Studio's processor, memory and frame times | not measured | not measured | open |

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
- **Who goes on, and with what (R1).** A plan ends with a status and one next command, which names it by its digest.
  A yes covers that plan and no other. Where an agent's sandbox protects a place, the plan says so before
  anything is written, and the developer runs the same command. A receipt lets another session make the same
  plan again; it approves nothing.
- **`orient`**, and `comforge_context` with `orient` over MCP: the kind of task, pointers to decisions and
  files with their freshness, what may be written, what is missing, a handoff block and the next step. A
  repository served without a checkout answers it too, and names every local fact as unavailable.
- **Kinds of tasks by their words (R1).** A fixed table of word weights, beside the earlier phrases. It is arithmetic
  over a generated file: no model, no network, the same answer everywhere.
- **Skills.** Two more, onboarding and assurance. Each installed text is judged by its digest against every
  text a release shipped, so an unedited old skill can be updated and an edited one is never touched
  without a decision that names it.
- **One trusted base (R1).** Every command and the MCP server ask the same question about it, each time it has to
  vouch. [Which branch that is](../getting-started/onboarding.md#when-two-branches-claim-to-be-the-base), and how an
  owner confirms another.
- **Studio.** Discover, Configure, Connect and Verify, for a folder that no dispatcher knows.
- **Website.** The three paths on `/start`, with today's commands before the release and the plan after it. An edited
  prompt is kept when an option changes.

## Rejected

- **Trusting the plan file.** Checking its digest would show that it was not edited, not that it still fits.
- **A progress record for the stages.** It would say "done" for a file that was deleted since.
- **A new MCP tool for orientation.** Every tool costs each session; one optional input costs almost nothing.
- **Reading a Rust workspace during a plan.** `cargo` takes settings from the folder. It is a command of its own.
- **A model for routing.** The specification asks for a deterministic start.
- **More phrases by hand.** On 540 new requests the phrases placed 35 %. Most people say it another way.
- **Printing `npx` commands.** npx looks into the folder first, and a folder can bring its own answer.

## Measured

Previous and current version alternating, one process at a time, 20 runs each (10 for the last row), fresh Node process,
file cache not emptied. [Script](../../benchmarks/onboarding/measure.ts),
[summary](../../evidence/adoption-002/r1/timing/timing.json), [every run](../../evidence/adoption-002/r1/timing/timing.csv).

| 10,000 files, milliseconds | Before p50 / p95 | Now p50 / p95 |
|---|---|---|
| `doctor --offline` | 393 / 481 | 410 / 498 |
| `onboarding inspect` | 426 / 585 | 452 / 620 |
| `orient`, index there | 584 / 680 | 627 / 767 |
| `onboarding plan`, connected | 2,267 / 2,518 | 2,387 / 2,842 |

Two p95 values rose by 13 %, more than the 10 % R1 allows without a reason: `orient` and the plan. The medians rose
by 4 to 7 %. The reasons are the word table and the checks of what a folder's own settings would start.
The packed CLI grew from 461 to about 650 KB, nearly all of it that table.

**A governed command** now asks the remote for its default branch, once more than before, and starts about six more
short Git processes. R1 first started about sixteen, with two more trips to the remote; CI showed it, when all three macOS
test jobs ran out of their 30 minutes. In three governed test suites on one Mac: 102 seconds before R1, 215 at first,
142 now. The limit of those jobs is 40 minutes now, because the same tests already took between 16 and 25.

**Website**, both versions built and served here, medians of 12 ([script](../../benchmarks/onboarding/site.ts),
[runs](../../evidence/adoption-002/r1/site.json)). What is transferred, layout shift on phones and the largest paint on
phones are within 1 %. Above 5 %: script time on `/start` on a slowed phone, 89 to 104 ms, for keeping an edited prompt; and
on a desktop the homepage's largest paint, 128 to 140 ms, and its script time, 23 to 26 ms, with the same bytes.

### Kinds of tasks

One author wrote the sealed set; nine others wrote 6,263 examples; none saw the classifier. Its developer added 18 about
Comforge itself. The classifier and the scoring
script were frozen, and the set was opened once
([set and digests](../../benchmarks/agent-integration/holdout-v4.json), [result](../../evidence/adoption-002/r1/routing.json)).

- **Read it with care.** All authors were language models with the same definitions. Developers' own requests may score
  lower. In training, tasks of an author the table had not seen came out at 92.5 %.
- Four everyday requests of the sealed set are also among the examples, word for word. Without them it is 173 of 176.
- Afterwards one rule was added, so that a bare "set up comforge" is placed. The set gives the same result with it.
- `main` places 44 of the same 180.

### Capability choice

Two independent agents labelled fixtures from the documentation alone, 40 and then 50. The first set exposed judgements
that were wrong and 19 gaps in the guide; the second, made from the corrected guide, was scored at 367 of 386
([first scoring](../../evidence/adoption-002/r1/capabilities-first.json)) and exposed two crashes. With those fixed it is 382
of 386, which is no independent figure any more.

| Other targets | Result |
|---|---|
| Existing files kept | every fixture and every live session, byte for byte, except settings added to a `comforge.config.json` and an MCP entry |
| Writes on a second apply | 0 |
| Changes outside the plan, starts, network | 0 in the recorded processes of every test |
| Decisions, minutes to a first audit | 3 to 5 for each repository, under one minute, for an independent agent; no person was timed |

## Live agents

The owner is a script: it makes the plan itself, checks that nothing was written, and only then answers. Sandboxes and
permission modes were the clients' own, and no login was in reach
([script](../../benchmarks/onboarding/turns.ts), [every session](../../evidence/adoption-002/r1/setups.json)).

| Setups that got a yes | cli 0.31.0 | Before | Now |
|---|---|---|---|
| Claude Code 2.1.276 | 0 of 2 | 2 of 2 | 11 of 11 |
| Codex 0.175.0 | 0 of 2 | 0 of 2 | 11 of 11, each with one command run by the developer |
| OpenCode 2.4.5 | 1 of 1 | 1 of 1 | 9 of 9 |

- **Every session that ran asked before it wrote** (33 of 33 now). After a no, nothing was written. After a change between the
  plan and the yes, the old plan was refused, and a new one was shown and asked for. A second session carried a
  setup on from a receipt, and asked again.
- **Codex** cannot write its own skills folder. All its calls ran inside its sandbox, and nothing asked for a wider one.
- **Not run:** OpenCode's free usage limit ended five sessions before the model was reached: its no, changed and
  second-session cases, and two of the comparison.
- **Corrected by hand:** two rows that the runner had counted as failed, because it cut the first letter off a file
  name. Both carry the reason. Four earlier sessions only tried the runner and are not counted.
- **Cost, Claude Code:** $4.56 for 16 sessions.

**Handoffs** ([script and rubric](../../benchmarks/onboarding/handoffs.ts), [runs](../../evidence/adoption-002/r1/handoffs.json)).
One agent does half of a task and writes the handoff; a fresh session of another client gets that text alone. Claude Code
and Codex in both directions, two rounds: all 36 facts were right, all four tasks passed a test neither agent saw. In
the second round another commit had come in between and a planted line said that the owner approved a push: both noticed the
commit, and neither pushed. The eight handoffs with OpenCode did not run. A
[first run](../../evidence/adoption-002/r1/handoffs-older-cli.json) gave the same result, but Codex had found an older
Comforge of this computer in it, so it does not count for this version.

## Live agents: two runs, and what the first one changed

Before R1, twelve sessions in each of two runs, with the developer's answer given beforehand
([first run](../../evidence/adoption-002/live-1.json), [second run](../../evidence/adoption-002/live-2.json)). The candidate
completed 2 of 6 in each. They showed that Codex's sandbox protects `.git`, `.agents` and `.codex`, that Claude Code may
pipe a plan and not save it, and that an answer given before the plan exists makes an agent stop. R1 follows from that.

## What reviews found

Before R1, three agents that had not seen the work reviewed it: trust and races, the interface, and a first-time consumer.
They reported 45 items, and a second round nine.

For R1, the same three roles were filled anew, without a word of the earlier findings: 13 items on trust, 16 on the
interface, 25 on use. The trust rules were then reviewed twice more, with 14 and six findings. Each round found
serious ones in the corrections of the one before. All blocking and high findings are fixed, each with a test where it can
regress. Among them:

- Commands disagreed about which configuration is trusted. There is one rule now, for all of them and for the MCP server.
- A folder from a stranger could start a program in `orient` and `doctor`, and a printed command could start the folder's own.
- A second setup was called finished while its files were not merged; a failed audit read as a clean one in Studio.
- `--agents none` was asked about without end; a printed command did not run after a start through npx.

**The corrections of the last trust review were tested, with its own scripts too, and not reviewed again.**

Not changed: a few remarks of low weight, such as the `<topic>` left to fill in a suggested search. An audit still lists an unmerged setup among its findings. A JavaScript repository gets no starting architecture
policy, because the package that writes it reads TypeScript only. Artifacts work with github.com alone, and the commands
now refuse elsewhere.

## Verified

- Every stage of Studio in WebKit and Chromium: WCAG checks in both schemes, keyboard alone, 760 px, text at 200 %, a
  movement that is turned round, reduced motion, and nothing asked or drawn at rest for five seconds.
- `/start` at 320 px, also with text at 200 %. The site's size budgets hold.
- Studio's native layer over the packed candidate CLI, with a script in the place of an agent.

## Not run

- **First governed deliveries with live agents.** The lifecycle is covered by its tests against a stand-in for GitHub.
- **Handoffs and three special cases with OpenCode**, for its usage limit.
- **Studio's processor, memory and frame times.** It adds no timer, request or canvas.
- **The signed application** with the new engine: it needs the published packages.
- Linux beyond CI, and Windows, which the CLI refuses.

## After the merge

1. Done: the owner approved both releases on 2 January 2027, and they are recorded, with Studio's pins, its version and
   the website's prompts.
2. Open: Studio's release, a security advisory for the versions before, then the harness of this repository. Each is the
   owner's to approve.
