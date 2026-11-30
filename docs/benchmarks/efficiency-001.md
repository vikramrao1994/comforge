# efficiency-001: context and round-trip audit, and what changed

**Status: component measurements only.** Everything here is measured offline, on scripted
workloads, in characters and calls. No model ran, no tokenizer ran, and nothing here is an
end-to-end token saving. The [compact campaign](e2e-001-diagnosis.md) result stands unchanged:
ordinary tools were cheapest on every task. Whether the changes below move that result is not
known until an authorized live comparison runs.

- **Baseline (frozen):** source commit `1fd12329183bf561424f06d2378ce5cfe30f3276`, tree
  `a6347ca86a6a1bb885c98ff8896af2f0a2cc14ef`: `@comforge/cli` 0.9.0 and `@comforge/mcp` 0.7.1
  as the compact campaign ran them, plus the read-origin fix.
- **Candidate:** this change. Both trees' source digests are in the evidence files.
- **Method:** one script,
  [`measure.ts`](../../benchmarks/experiments/efficiency-001/measure.ts), runs the same
  workloads in each tree against a real Git repository and an in-process synthetic GitHub;
  [`compare.ts`](../../benchmarks/experiments/efficiency-001/compare.ts) subtracts. A step a
  tree cannot do is recorded as unsupported, never substituted.
- **Evidence:** [`evidence/benchmarks/efficiency-001/`](../../evidence/benchmarks/efficiency-001/README.md).

## Audit: where context and round trips go

From the compact campaign's records and the baseline measurements:

| Source | Measured | Finding |
|---|---|---|
| Tool schemas in every model call | 21,342 characters for 21 tools (executor and publisher, compact discovery); 11,726 for 13 read-only tools | The largest fixed cost of the MCP arm. Compact discovery was already on in the campaign, so the remaining lever is fewer tools, not shorter schemas |
| Text and structured content | A default result carries the same JSON twice (for example 905 + 905 characters for one status read) | `--summary-text` already removes the duplicate for clients that read structured content. Which representation a client gives the model is the client's choice and is not measurable here |
| Result envelope | 95 characters per result (`schema`, `tool`, `ok`, `exit`, `summary`) | Small. Not changed |
| Refusal rounds on resume | A session that does not know the preconditions meets them one refusal at a time: 6 calls, 3 of them refusals, to reach a planned delivery | The largest avoidable round-trip cost found. The literals a result needs were in no tool result at all |
| Repeated reads | A second read of an unchanged record or document returns all of it again | Avoidable when the caller says what it holds |
| Status history | `comforge_status` for one initiative is 905 characters whether it has 1 or 4 validations | Already bounded: history is behind `comforge_evidence`. Not a hotspot |
| Instructions | `packages/mcp/llms.txt` 5,971 characters, `packages/cli/llms.txt` 5,822 | A fixed cost per call when a client loads them as instructions |
| CLI arm on the bug-fix task | 26.5 model calls against 10, the campaign's largest outlier | Which commands they were was not recorded, so the cause cannot be attributed. The call log added in the diagnosis revision records it in future runs |

Not measured: token counts (no tokenizer is authorized locally), cache behaviour, and anything
about how a model chooses calls.

## What changed

All of it is additive and opt-in. No existing result, input or check changed, apart from one
new field named below.

### 1. A resume brief in one read

`comforge context --initiative ID` and `comforge_context` with `initiative` return one
initiative's stage, checkout head, whether the recorded validation, publication and completion
are of that head, every blocker at once, the commit trailer and completion literals the
repository requires, and the next step. It reads the local record, the trusted configuration and
local Git only.

It reports and decides nothing. `verify` and `deliver` run every check again, so a wrong brief
cannot let a write through; the tests assert that `verify` still refuses what the brief listed.
History stays in `status` and `comforge_evidence`; the brief counts what it left out and
`expand` adds named sections.

### 2. Unchanged answers

The brief and `comforge_knowledge_get` return a `digest`. Passing it back as `known` returns
only `{unchanged, digest}` (and the freshness, for knowledge) while the answer is identical.

**Nothing is cached.** The server computes the full answer on every call and compares digests,
so there is no cache to invalidate, share between principals or leak. The digest covers the
whole answer, including the checkout head, uncommitted changes and the index head. Any change
returns the full answer. The saving is response size only, not latency.

### 3. Tool sets

`--toolset knowledge|investigation|review|execution|maintenance` (option `toolset`) lists one
task kind's tools. A set only narrows: a tool is listed when the principal's profiles permit it
and the set names it. It is the operator's static choice at launch. Nothing escalates during a
session, a tool outside the set is not registered at all, and `comforge_capabilities` names the
set and the tools it left out.

**Client support.** This is a static fallback and works with any MCP client. Lazy tool loading
by the client (listing names and fetching schemas on demand) would make it unnecessary where it
exists, but it was not verified against any client here and nothing depends on it.

## Results

Characters are exact. Percentages compare the candidate with the baseline's listing or route for
the same profiles and text mode.

### Discovery (compact)

| Profiles | Tool set | Tools | Baseline | Candidate | Change |
|---|---|---|---|---|---|
| read-only | none | 13 | 11,726 | 12,207 | **+4.1%** |
| read-only | knowledge | 4 | 11,726 | 4,445 | −62.1% |
| read-only | investigation | 12 | 11,726 | 11,617 | −0.9% |
| read-only | review | 8 | 11,726 | 8,129 | −30.7% |
| executor + publisher | none | 21 | 21,342 | 21,823 | **+2.3%** |
| executor + publisher | knowledge | 4 | 21,342 | 4,445 | −79.2% |
| executor + publisher | investigation | 12 | 21,342 | 11,617 | −45.6% |
| executor + publisher | execution | 8 | 21,342 | 7,945 | −62.8% |
| executor + publisher | maintenance | 8 | 21,342 | 7,220 | −66.2% |

**Without a tool set, discovery got larger** by 481 characters: the new inputs cost schema
text on every call. The investigation set barely helps a read-only principal, because it is
nearly all of that principal's tools.

### Session start per entry point

What a client reads before its first useful call: the compact tool listing, the server's
initialization instructions, and the `comforge_capabilities` call the general instructions ask
for. A tool set's instructions name the repositories, so that call is optional there.

| Entry point | Baseline | Candidate with its tool set | Change | Candidate without a set |
|---|---|---|---|---|
| Read-only knowledge (`read-only`, `knowledge`) | 14,025 and 1 call | 4,896 and 0 calls | −65.1% | 14,506 |
| Investigation and review (`read-only` + `reviewer`, `review`) | 15,306 and 1 call | 9,656 and 0 calls | −36.9% | 15,787 |
| Execution and publication (`executor` + `publisher`, `execution`) | 24,158 and 1 call | 8,434 and 0 calls | −65.1% | 24,639 |

A set's instructions are 342–489 characters against 191 for the general text. A client that also
loads `packages/mcp/llms.txt` as instructions adds its whole length to either side (5,965
baseline, 6,695 candidate).

### Resuming a half-finished initiative

A checkout with one commit lacking the trailer and one uncommitted file; the end state is a
planned delivery (`execute: false`). Both trees reach it with no GitHub write.

| | Baseline | Candidate |
|---|---|---|
| Route | status, then one refusal per precondition | brief, verify, plan |
| Calls | 6 | 3 |
| Refusals | 3 | 0 |
| Text characters, default | 2,304 | 2,189 (−5.0%) |
| Text characters, `--summary-text` | 921 | 229 (−75.1%) |
| Structured characters | 1,587 | **2,189 (+37.9%)** |

The gain is three fewer round trips, not fewer characters: the brief alone is larger than the
refusals it replaces. A scripted caller is not an agent, and an agent may take neither route.

### Re-reading

| Workload | Baseline | Candidate | Change |
|---|---|---|---|
| First read of one initiative | 905 (status) | **1,216 (brief)** | **+34.4%** |
| Three reads of an unchanged initiative | 2,715 | 1,736 with `known` | −36.1% |
| Two reads of a 2,000-character document | 4,634 | 2,741 with `known` | −40.9% |
| Two reads of a 20,000-character document | 40,634 | 20,741 with `known` | −49.0% |
| The same two reads without `known` | 40,634 | **40,786** | **+152 characters** |

The brief and status are not the same information: the brief adds head freshness, blockers and
literals, and leaves the history out.

### Real scale: 1,228 documents, 26,081 sections

[`scale.ts`](../../benchmarks/experiments/efficiency-001/scale.ts) generates a public synthetic
corpus of the size the index was built for (11.2 MB of Markdown; the counts above are the
index's own), indexes it with each tree's own lexical index and reads it through each tree's
server. Both trees return the same documents in the same order for all 12 searches and the same
text for all 24 reads (`parity` in the evidence).

| Workload | Baseline | Candidate | Change |
|---|---|---|---|
| Index build on first use | 1.1 s, 27.1 MB index, about 110 MB memory | the same | none |
| 12 searches | 134,408 chars | 134,408 chars | none |
| 24 first reads (6 documents; outline, sections, full, full at 40,000 bytes) | 364,719 | **366,543** | **+1,824** (76 per read) |
| The same 24 reads again, nothing changed | 364,719 | 11,808 with `known` (24 hits) | −96.8% |
| The same 24 reads after one document was edited and one added | 364,753 | 71,620 with `known` (20 hits, 4 misses) | −80.4% |
| Reading one document in full again after losing it | 23,244 | 23,244 | none |
| Latency of 24 reads | 3.2 s | 3.2 s with or without `known` | none |

**Break-even.** The digest costs 76 characters per read. One avoided re-read of an average answer
(15,273 characters) repays about 200 reads. A caller that never re-reads, or that lost the text
and must read in full again, only pays.

**`known` does not reduce latency or server work.** The answer is computed and authorized in
full before the digests are compared.

Initiatives, 30 of them, one with 25 validations:

| Workload | Baseline | Candidate |
|---|---|---|
| List all, page size 10 | 3 calls, 4,151 chars | the same |
| List all, page size 50 | 1 call, 3,783 chars | the same |
| Where five initiatives stand | 5 status reads, 4,526 chars, about 1 ms | 5 briefs, **6,082 chars, about 230 ms** |
| The same five again, unchanged | 4,526 | 1,300 with `known` |
| One initiative's 25 validations | 3 pages, 6,836 chars | the same |

**The brief is slower and larger than a status read:** about 46 ms each against under 1 ms,
because it runs four local Git commands to check the checkout. Use it when the checkout's state
matters, and `comforge_status` otherwise.

### The CLI

[`cli.ts`](../../benchmarks/experiments/efficiency-001/cli.ts) runs the same scripted workflows
through each tree's CLI and records what a shell tool returns: stdout plus stderr, invocations
and process time. Each tree is read twice: in the flags its own quickstart tells an agent to
pass ("documented": `--json` at the baseline, `--agent` in the candidate) and in
`--json --compact`, which both have. The second isolates the route from the encoding.

**Audit.** What the baseline CLI costs an agent that follows its instructions:

| Source | Measured | Finding |
|---|---|---|
| The first step the quickstart asked for | `capabilities` is 9,463 characters indented, 7,857 compact | The largest single read, and needed only for the command table and error codes |
| Indented JSON as the documented mode | 23–27% larger than one line for the same content | `--compact` existed since 0.3.0 but the quickstart said "always pass `--json`" |
| Errors | Always indented on stderr, even with `--compact` | 459 against 363 characters for two refusals |
| Resuming an interrupted initiative | 6 invocations, 3 of them refusals | The same refusal rounds as over MCP; the completion literals were in no output |
| stdout and stderr | A result goes to stdout only and an error to stderr only | No duplication found |
| Process start | 50–62 ms per invocation under Bun; about 120 ms under Node for the published package, of which about 21 ms is Node and about 62 ms module loading | No command-specific hotspot. **Not changed:** lazy loading would save part of 60 ms only on `--version` and `--help`, against seconds per model call |

**Changed.** `--agent`: exactly `--json --compact`, with the error on one line of stderr too;
the same content and exit statuses. `knowledge get --known`, with the rules of the MCP tool.
The quickstart now names one entry point per task instead of `capabilities` first, and says a
read-only question needs no lifecycle command.

| Workload | Baseline | Candidate | Change |
|---|---|---|---|
| Session start, documented: quickstart plus first reads | 15,935 chars, 2 invocations | 7,109 chars, 1 invocation | −55.4% |
| Session start, both compact | 14,167 | 7,109 | −49.8% |
| Quickstart alone | 5,820 | **6,619** | **+799** |
| Resume to a planned delivery, documented | 6 invocations, 3 refusals, 2,230 chars | 3 invocations, 0 refusals, 1,831 chars | −17.9% |
| The same, both compact | 1,908 chars | 1,831 chars | −4.0% |
| Process time of that route (invocations × median) | about 371 ms | about 185 ms | half |
| Three reads of one initiative | 4,113 (status, documented) | 1,383 (brief with `--known`); 3,126 (status) | |
| List 30 initiatives, documented | 19,202 | 14,420 | −24.9% |
| List 30 initiatives, both compact | 14,420 | 14,420 | none |
| Two refusals | 459 | 363 | same error codes |

**What this does and does not show.**
- Most of the session-start gain is not running `capabilities`; an agent that needs the command
  table still pays for it.
- With the encoding held equal, the resume route saves three invocations and 4% of the
  characters. As over MCP, the gain is round trips.
- The list of initiatives is unchanged apart from the encoding the compact flag already gave.
- The compact campaign's CLI arm already passed `--json --compact`, so the encoding change is
  not expected to move that arm. Its bug-fix outlier (26.5 model calls against 10) is still
  unattributed: the runs did not record which commands were called, and nothing here explains it.
- These are invocations of a script, not model calls. No 5–20% CLI improvement is observed or
  promised.

### Digest reuse: the rules and what was tested

- The server authorizes the caller and computes the current answer first. A principal without
  the repository gets the same refusal with or without a true digest.
- A knowledge digest covers the repository id, the status and the document as returned for those
  options. It does not cover the freshness: when the index moved to another head and the
  document did not change, the marker comes back with the **current** freshness, including a
  stale one.
- A different repository, different options, an edited document, a missing document, a refusal
  and a wrong digest are all misses or refusals, never "unchanged".
- **A digest is not the content.** Send `known` only while the full answer is still in context.
  After a new session or a compacted context, read without it. This is an instruction to the
  agent in the tool set's own initialization text and the quickstart; nothing can enforce it,
  and nothing here shows that response de-duplication saves model context in a live session.

### Representations, measured and not adopted

For a list of 40 initiatives (4,575 characters as minified JSON, the current form):

| Form | Characters | Decision |
|---|---|---|
| Indented JSON | 6,664 | Not used by the server |
| Minified with null fields left out | 3,081 (−32.7%) | **Not adopted:** an absent key and a null are different facts to a contract-validating client |
| Line-per-row table (TOON-like) of flattened rows | 1,980 (−53.0% against the same rows as JSON, 4,210) | **Not adopted:** it needs the nested validation flattened first, cannot carry nested or optional fields, and needs a decoder no client has. The list is also not a measured hotspot |

## Costs and negative results

- Default discovery is 2.3–4.1% larger.
- The first brief is 34% larger than a status read.
- Every `comforge_knowledge_get` answer is 76 characters larger (the `digest` field), a net loss
  for a caller that never passes `known`.
- The quickstarts grew: `packages/mcp/llms.txt` by 730 characters and `packages/cli/llms.txt`
  by 799.
- The brief takes about 46 ms against under 1 ms for a status read.
- `known` only helps when the model passes the digest back; nothing makes it.
- The cause of the CLI arm's outlier on the bug-fix task is still unattributed, and the cause of
  arm E's two handover failures is still undetermined. The brief removes the refusal rounds the
  [handover replay](e2e-001-diagnosis.md) found; it is not shown to fix those failures.

## Not done

- **Lighter workflows.** No lifecycle check was removed or made optional. Read-only
  investigation already needs no lifecycle call; the knowledge and investigation sets make that
  the listed surface.
- **Batched mutations.** None. Each write keeps its own authorization and head check.
- **Server-side caching, retrieval changes, new protocols.** None.

## Status per review finding

| Finding | Status | What exists | What does not |
|---|---|---|---|
| M1 efficient paths as the normal workflow | **PASS (offline)** | Tool-set table and three minimal entry points in the MCP quickstart; per-set initialization instructions naming the repositories; brief, status and evidence guidance; tests of the executable with `--toolset`, of profile and set intersection, of an unknown set and of the unchanged default; catalog and instructions measured together | No automatic tool selection exists or is claimed. Client-side lazy tool loading is not verified for any client. Consumer guidance follows adoption of a release |
| M2 safe digest reuse | **PASS (offline)** | The rules above, each with a test; first-read cost, repeated-read saving and re-expansion cost measured | That an agent keeps the rule after compaction is not testable offline |
| M3 real-scale offline evaluation | **PASS** | 1,228 documents and 26,081 sections, parity checked, sizes, calls, latency, index cost and break-even | Synthetic text, lexical retrieval only; no private corpus and no hybrid retrieval |
| M4 release transition and full validation | **BLOCKED** | See the pull request for the exact-head results | The `@comforge/mcp` 0.7.2 release and its record are the owner's; the rebase and the release rehearsal wait for them |
| M5 real-repository protocol | **outside this repository** | Tracked at the consumer boundary | Not run; nothing private is published here |
| CLI P0 audit and read-only orchestration | **PASS (offline)** | The audit table above; the brief serves the CLI too; one entry point per task; a read-only question needs no lifecycle command | No command trace of the bug-fix outlier exists, so nothing is attributed to it |
| CLI P1 compact output and instructions | **PASS (offline)** | `--agent`; instructions and first reads measured together | The quickstart itself is 799 characters longer |
| CLI P1 digest reuse | **PASS (offline)** | `--known` on the brief and on `knowledge get`, with tests for an edit, another head, other options, a wrong or malformed digest and a missing document | Saves response size only |
| CLI P2 process start | **audited, no change** | 50–62 ms under Bun, about 120 ms under Node, no command hotspot | No optimization was justified; no daemon |
| L1 lighter workflows, open diagnostics | **PARTIAL** | A set's instructions make the `comforge_capabilities` call optional. No lifecycle check was removed | The bug-fix outlier's commands and the cause of the two handover failures remain unknown: the compact runs recorded neither, and no new run was authorized |

## Acceptance

| Item | Status |
|---|---|
| Baseline and candidate frozen by commit, tree and source digest | done |
| Same workloads on both trees, equivalent end state checked | done (`sameEndState: true`) |
| Refusal and write parity | done: 0 GitHub writes on both; `verify` refuses what the brief lists |
| Isolation and invalidation of `known` | done: no cache exists; changed head, file, document and index head each return the full answer |
| Tool sets never widen | done: a read-only principal with the execution set gets no executing tool |
| Token counts | **not measured:** no local tokenizer; characters only |
| Live effect on an agent session | **not measured:** needs a separately authorized run |
| Release and consumer adoption | **not done:** owner-governed, separate |
