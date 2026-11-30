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

## Gates

| Gate | Status |
|---|---|
| A2 adoption audit and ownership | PASS (above) |
| A3 portable intent guidance and routing with native fallback | PASS (offline): 17/24 held-out, 0 false routes, 1 wrong class, weak history recall reported |
| A4 tested skills and client configuration | PASS (offline): installer tests cover dry run, idempotence, no overwrite, `.mcp.json` merge; what a live client loads is not observed |
| A5 native tool search feasibility and decision | PASS: decision above; the live view is unverified |
| A6 offline comparison and exact-head validation | PASS, see the pull request's validation |
| A7–A9 guided protocol review, live evaluation, release and adoption | at the consumer boundary and owner-governed; not done here |
