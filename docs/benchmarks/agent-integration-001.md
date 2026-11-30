# agent-integration-001: intent guidance, task routing and agent assets

**Status: offline component evaluation.** No model ran, no tokenizer ran, and nothing here is a
measured change in how an agent behaves or what it costs. That needs a live comparison, designed
below and not run. Earlier results stand: ordinary tools were cheapest on every synthetic task
([e2e-001](e2e-001-diagnosis.md)), and the paused real-repository campaign's numbers are not
used here.

- **Baseline:** Comforge `main` at `6bd35cf` (`@comforge/cli` 0.10.0, `@comforge/mcp` 0.8.0, as
  published).
- **Candidate:** this change.
- **Method:** [`measure.ts`](../../benchmarks/agent-integration/measure.ts) runs on each tree;
  evidence in [`evidence/benchmarks/agent-integration-001/`](../../evidence/benchmarks/agent-integration-001/).

## Audit: why agents bypass the tools

Sources:
- the integration of one mature consumer repository (instructions, skills, hooks, MCP
  configuration);
- this repository's agent-facing surface;
- the current Claude Code documentation;
- the sanitized tool-call metadata of the paused real-repository campaign (no answer was read).

| Finding | Evidence | Consequence |
|---|---|---|
| The tools say what they do, never when to use them | All 22 tool descriptions; the server instructions said only "Call comforge_capabilities first" | An agent cannot tell a history question (knowledge search) from a code question (its own search) from the listing |
| A client that defers tool schemas sees only names and instructions at start | Claude Code's documentation: tool search is on by default; the model sees tool names and server instructions, and matches the opening words of descriptions when it searches | The instructions are the one always-present place for intent guidance; descriptions must lead with when to use the tool |
| Tools that cannot work are still listed | In the campaign's MCP arms, 9 of 20 Comforge calls failed: the GitHub reads had no credential or network (5), and initiative state was absent from a fresh clone (4) | Wasted round trips on calls that could only fail |
| Routing exists but nothing points to it | `context --task` and `comforge_context` with `task` route against a repository's manifest; the consumer's instructions never mention them, and the MCP quickstart did not document `task` | The routing was unused |
| No agent asset is installed | `comforge init` writes only the configuration. The repository's own skills are not shipped. The consumer has 2 auto-discovered skills, neither about Comforge | Nothing tells a session when Comforge helps |
| One consumer's instructions frame the tools narrowly | The consumer's 35 KB instructions file gives Comforge one bullet about "engineering history". It sends code questions to other tools and offers grep as the fallback | Bypass is the reasonable reading of the instructions (consumer-side; not changed here) |
| The campaign runner did not use the client's tool search | The runner allowed only `Bash,Read,Glob,Grep`, so the client's tool-search tool was not available. The records show 16 tools advertised at start | That campaign measured eager schema loading, not the client's default (whether the client loads eagerly then is from the documentation, not observed) |

Tool non-use is not the same as inappropriate non-use: a code-navigation question is answered
best by the agent's own search, and every change below says so.

## What changed

1. **Intent-first initialization instructions** (`instructionsFor`). One line per intent, shown
   only when the server lists that line's tool. They cover:
   - decisions and history (knowledge search, then sections, then the current source);
   - resuming an initiative (`comforge_context` with `initiative`), and task routing
     (`comforge_context` with `task`);
   - the stored state (`comforge_status`);
   - reviews and delivery.

   They end with "Not for finding or reading code". Every tool they name is listed: a test
   checks it.
2. **Descriptions lead with when to use the tool** for the seven tools an agent reaches first.
   The catalog grows from 1,946 to 2,127 characters.
3. **Deterministic intent routing** (`classifyIntent`, `@comforge/cli`).
   - Six generic classes: history, handover, review, code navigation, implementation and
     delivery. Each matches cues as whole phrases, weighted by phrase length.
   - A class wins only with more than 1.5 times the next class's score; otherwise the result is
     ambiguous and names both.
   - Each recommendation gives where to start, when that entry point is the wrong tool, and what
     to verify. Code navigation recommends the agent's own tools.
   - No model or embedding call. A repository extends or replaces classes in its manifest's
     `intents` section, which `context check` validates.
   - `context --task` returns the `intent` even without a manifest.
4. **GitHub reads that cannot work are not listed** (`trackerReads`, `--offline`). The launcher
   leaves them out when no configured credential resolves, or with `--offline`, and
   `comforge_capabilities` says why and what to use instead. The default listing is unchanged
   when a credential resolves.
5. **Agent assets** (`comforge agent install --client claude-code [--mcp]`).
   - Four task-shaped skills: decisions and history, resuming an initiative, task routing, and
     delivery. Each says when not to use Comforge.
   - With `--mcp`, a `comforge` entry in `.mcp.json`: read-only, compact discovery, the chosen
     tool set.
   - A dry run until `--write`. It never overwrites an edited file or another server entry
     without `--force`.
6. **Selection telemetry, sanitized:** audit events add the tool set and the routed intent class,
   never the task text.

## Results

### Routing on held-out tasks

[`heldout.json`](../../benchmarks/agent-integration/heldout.json): 30 generic tasks, written before
the first measurement and not tuned against. The classifier was developed against separate
fixtures in the unit tests.

| | Baseline | Candidate |
|---|---|---|
| Labelled tasks routed to the right class | 0 / 24 (no routing) | **17 / 24** |
| Labelled tasks routed to a wrong class | 0 | **1** ("incident review" matched the review cue) |
| Labelled tasks left unrouted (the agent's own tools) | 24 | 6 |
| Tasks meant for the agent's own tools that stayed there | 6 / 6 | 6 / 6 |
| Code questions sent to a Comforge entry point | 0 | **0** |

**Recall on history questions is weak: 1 of 5.** Paraphrases without a cue word ("the reasoning
behind", "designs did we consider", "changed … and why") are unrouted, so the agent proceeds with
its own tools. An unrouted task costs nothing; a wrong one costs a misdirected first step. This
is the limit of deterministic cues. It is reported, not tuned away.

### Session start and offline availability (compact discovery)

| Configuration | Session | Tools | Instructions (chars) | Deferred view: names + instructions | Full listing | Listed but unusable offline |
|---|---|---|---|---|---|---|
| read-only, all tools | online | 13 → 13 | 191 → 1,010 | 431 → 1,250 | 12,207 → 12,388 | — → — |
| read-only, all tools | offline | 13 → 7 | 191 → 1,007 | 431 → 1,154 | 12,207 → 7,365 | 6 → 0 |
| read-only, investigation set | online | 12 → 12 | 522 → 1,084 | 736 → 1,298 | 11,617 → 11,798 | — → — |
| read-only, investigation set | offline | 12 → 6 | 522 → 1,081 | 736 → 1,202 | 11,617 → 6,775 | 6 → 0 |
| read-only, knowledge set | online | 4 → 4 | 451 → 707 | 547 → 803 | 4,445 → 4,513 | — → — |
| read-only, knowledge set | offline | 4 → 4 | 451 → 707 | 547 → 803 | 4,445 → 4,513 | 0 → 0 |
| executor+publisher, execution set | online | 8 → 8 | 489 → 921 | 623 → 1,055 | 7,945 → 8,012 | — → — |
| executor+publisher, execution set | offline | 8 → 7 | 489 → 918 | 623 → 1,037 | 7,945 → 6,965 | 1 → 0 |

- **Costs:**
  - The always-present instructions grow by 256–819 characters.
  - The four skills add 718 characters (about 180 tokens) to a skill-listing client's start; the
    bodies, 2,774 characters, load only when a skill is used.
  - A routed task's answer grows by about 70 tokens.
- **Offline gain:** six tools that could only fail are no longer listed, and the full listing
  shrinks by 40–42%.
- **Correctness:** every CLI command and MCP tool named in a recommendation or skill exists. One
  defect was found and fixed by the measurement itself: a recommendation named a CLI `issue`
  command, but that read is MCP-only.

## Native tool search (decision)

- **Decision:** rely on the client's own deferred loading; no custom tool search. The
  documentation describes it as on by default, matching names and descriptions and loading a
  schema on demand. A server-side search tool would duplicate it, and on a client that loads
  every schema anyway it would save nothing.
- **What Comforge can do:**
  - make the always-present text useful (the instructions);
  - put the deciding words first in descriptions;
  - list only what can work.

  Static tool sets remain the fallback for clients without tool search.
- **Not verified here:** what the model sees in headless mode with the client's tool search
  enabled. That needs a session; the guided-evaluation protocol enables the client's default and
  records what it advertises.


## Revision 1: owner review of this change

### M1: recognising decision-history questions

The classifier gains bounded regular-expression patterns for paraphrased rationale ("the
thinking behind", "how did we end up", "what motivated", "designs we considered", "was it always",
"earlier attempts", "trade-offs that led", "why not"). It also gains an explicit **mixed** outcome:
when decision history and current code are both asked for, it recommends knowledge search, then
the source. Any other close pair stays ambiguous. Confidence labels describe score margins and
are not probabilities.

Data and integrity:
- **`holdout-v2.json`:** 60 tasks written by an independent agent that saw neither the classifier
  nor the earlier sets. It was committed (digest recorded) before development and measured once,
  at the end. Six ticket-like ids were rewritten mechanically to the `DEMO` prefix for this
  repository's disclosure rule, without reading the tasks; the original digest is in the file.
- **`dev-v2.json`:** 38 new development tasks, tuned against.
- **`heldout.json`:** the original 30, known since revision 0, now regression data only.

**Sealed holdout (60 tasks), revision 0 against this revision:**

| Class | Revision 0 correct / support | This revision |
|---|---|---|
| history | 7/18 (precision 7/8) | 16/18 (precision 16/18) |
| handover | 3/7 (precision 3/3) | 5/7 (precision 5/5) |
| review | 5/7 (precision 5/5) | 6/7 (precision 6/6) |
| navigation | 6/8 (precision 6/7) | 6/8 (precision 6/7) |
| implementation | 5/7 (precision 5/5) | 7/7 (precision 7/7) |
| delivery | 3/5 (precision 3/3) | 5/5 (precision 5/5) |
| mixed | 0/4 | 1/4 (precision 1/1) |
| none | 4/4 (precision 4/26) | 4/4 (precision 4/11) |

| | Revision 0 | This revision |
|---|---|---|
| Correct | 33/60 | **50/60** |
| Wrong routes | 2 | 3 |
| Abstentions (ambiguous) | 3 | 0 |
| Tasks meant for native tools that stayed native | 4/4 | 4/4 |
| Code questions sent to Comforge | 0 | 0 |

Confusion of this revision on the sealed set (expected class, then what it got):

| Expected | Got |
|---|---|
| history | history 16, none 2 |
| handover | handover 5, none 2 |
| review | review 6, none 1 |
| navigation | navigation 6, none 2 |
| implementation | implementation 7 |
| delivery | delivery 5 |
| mixed | history 2, navigation 1, mixed 1 |
| none | none 4 |

- **History recall rises from 7/18 to 16/18;** 2 other tasks were wrongly routed to history.
- **Mixed recall is 1/4:** only joined requests are recognised as mixed.
- **Regression data:** the original 30 now score 29/30. The development set scores 38/38, as
  expected for the set it was tuned on.

### M2: the real client, without a model call

`client-observation.json` records the observations on Claude Code 2.1.276:
- **Configuration is recognised.** The client reads the project `.mcp.json` and starts the
  project's own pinned executable.
- **The server waits for approval.** A project server is "Pending approval" until the owner
  approves it interactively, so a headless evaluation must approve it explicitly in its own
  configuration.
- **The published 0.8.0 server** lists its 10 investigation tools, and no knowledge tools without
  the optional package. Its instructions are the pre-change text: the intent guidance reaches
  clients only with 0.9.0.
- **The installed skills** have valid, matching frontmatter. Descriptions are 151–173
  characters and bodies 593–818.

**Not observed** (each needs a model call): what the model sees at session start; whether
headless sessions list project skills; whether tool search defers this server's schemas. Gates A4
and A5 are therefore **PARTIAL**: the generated configuration and assets are verified, the live
client behaviour is not. A minimal synthetic smoke to observe them is designed in the guided
protocol and needs separate authorization.

### M3: recommendations that account for capabilities and state

Every entry point declares what it needs: local initiative state, the GitHub tracker, or the
knowledge index.
- **Known missing:** the start becomes its fallback. For a handover in a fresh clone, that is
  committed reports, the knowledge index and `git log`, labelled "historical reconstruction, not
  verified live lifecycle state". For a review offline, it is the provided specification and
  `git diff`.
- **Unknown:** the step is marked conditional, with the fallback beside it.

Availability comes from bounded local checks only:
- **State:** a direct lookup for the tickets the task names, at most three. It reveals nothing a
  read-only principal could not already list.
- **Tracker:** whether the configured credential variable is set.
- **Knowledge:** whether the optional package resolves.
- **Over MCP:** the server's own listing overrides all of these.

Scripted regression: across the 90 evaluation tasks, in a fresh offline clone, first steps that
would hit an unavailable service fall from 12 (revision
0) to **0** when availability is known. When it is not
known, 17 are marked conditional with a fallback
(more than revision 0's 12, because more tasks are
now routed). A lifecycle read that is called anyway refuses exactly as before (test). Not all
historical live failures are claimed fixed: the campaign's failed calls are not replayed here.

### M4: the installer starts the pinned local executable

`--mcp` writes `node_modules/.bin/comforge-mcp`; `npx` is no longer written.
- **Required before writing:** `@comforge/mcp` must be declared at an exact version and installed
  at that version, its executable must exist, and, when the project keeps a consumer record, the
  existing `comforge consumer verify` must pass for it.
- **Flag compatibility:** `--toolset` needs 0.8.0 or later and `--offline` 0.9.0 or later.
- **Refusals:** every refusal happens before any write, and a failed write reports exactly what
  was written.
- **Tests** cover a missing pin, a range pin, the wrong installed version, a missing executable,
  an unknown flag for the version, a failing consumer record, idempotence, merging, and the
  no-overwrite rule.

### M5: reconciliation with #41

This PR and #41 carry the same `@comforge/mcp` 0.8.0 release record and baseline: the four files
are byte-identical (same digests). Recommended order: #41 first. Then rebase this branch on the
resulting main; Git drops the duplicate commits because their changes are identical, and the
release rehearsal is rerun.

### Costs of this revision

- The classifier source grows by the pattern list.
- A routed answer carries the availability fields.
- Instructions and skills are unchanged from revision 0.

## Gates

| Gate | Status |
|---|---|
| A2 adoption audit and ownership | PASS (above) |
| A3 portable intent guidance and routing with native fallback | PASS (offline): sealed holdout 50/60, history 16/18, 4/4 native controls kept, 0 code questions sent to Comforge; mixed 1/4 |
| A4 tested skills and client configuration | PARTIAL: assets and configuration verified offline and against the real client's configuration reader; what a live session loads is not observed |
| A5 native tool search feasibility and decision | PARTIAL: decision made; deferred loading in headless sessions not observed |
| A6 offline comparison and exact-head validation | PASS, see the pull request's validation |
| A7–A9 guided protocol review, live evaluation, release and adoption | at the consumer boundary and owner-governed; not done here |
