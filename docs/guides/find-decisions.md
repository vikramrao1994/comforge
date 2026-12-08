<a id="find-past-decisions"></a>

# Search your repository's decisions

Find why something was decided, what was rejected, and the exact section to cite, from the
Markdown your repository has already committed. It works in any Git repository, offline, with
no configuration.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/knowledge
npx comforge knowledge search "why not cache prices for an hour"
```

![Terminal recording: a search for why prices are not cached for an hour returns the decision record and the trial report, then only the rejected-alternatives section is read](../assets/demos/decision-search.svg)

## Before you begin

- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later.
- **Packages:** `@comforge/cli` 0.18.2 and `@comforge/knowledge` 0.1.2 (the output on this page
  comes from those versions).
- **Repository:** any Git repository with committed Markdown. By default the index covers
  `docs/`, `README.md`, `AGENTS.md` and `CLAUDE.md`.
- **Side effects:** the first search writes a derived index to `.comforge/knowledge/`, which Git
  ignores. Nothing leaves your machine, and no credential is read.
- **Interfaces:** the CLI (below), the MCP tools `comforge_knowledge_search` and
  `comforge_knowledge_get`, and the TypeScript SDK run the same lexical search. Matching
  paraphrases with your own embedding provider is SDK-only:
  [hybrid retrieval](hybrid-retrieval.md).

<a id="search-and-cite"></a>

## 1. Search

Ask in the words your documents use. The index refreshes to `HEAD` before it answers.

```sh
npx comforge knowledge search "why not cache prices for an hour"
```

```text [output]
comforge knowledge
  kind: search
  freshness: {"status":"refreshed", … "head":"09cefd4…","indexedHead":"09cefd4…"}
  results: [{"rank":1, … "document":{"path":"docs/decisions/0001-widget-cache.md",
    "title":"0001 — Cache widget prices for five minutes", … "gitState":"committed","committed":true, …},
    "sections":[{"heading":"Decision", … "lines":{"start":9,"end":12},
    "snippet":"## Decision We «cache» «prices» for five minutes, «not» an «hour»."}]}]
```

Each result names its file, its best sections with line numbers, and whether the text is
committed. Add `--json` to get the result as one JSON document. Matching is by word: "chose"
does not find "choose". Narrow a search with `--doc-type`, `--domain`, `--path-prefix` or
`--ticket` ([CLI reference](../reference/cli.md)).

## 2. Read only the section you need

An outline lists a document's sections and their sizes; a section read returns only that text,
so an agent reads 100 bytes instead of a whole report.

```sh
npx comforge knowledge get --path docs/decisions/0001-widget-cache.md --outline
npx comforge knowledge get --path docs/decisions/0001-widget-cache.md --section "Rejected alternatives"
```

```text [output]
  mode: sections
  sections: [{"heading":"Rejected alternatives", … "lines":{"start":13,"end":16},"bytes":100,
    "content":"## Rejected alternatives\n\nAn hour-long cache showed stale prices at checkout during the March sale.\n"}]
```

## 3. Give the same search to your agent

Your agent gets the same two calls over MCP, plus a skill that tells it when to search:

```sh
npx comforge agent install --client claude-code --write
```

That writes four skills under `.claude/skills/`. Review them like code, then commit them. To add
the read-only MCP server as well, follow [your agent's setup page](../integrations/README.md).

<a id="in-typescript"></a>

## 4. Or search from TypeScript

The SDK runs the same lexical search inside your own program. The complete project is
[`examples/typescript/engineering-knowledge`](../../examples/typescript/engineering-knowledge/)
(`@comforge/knowledge` 0.1.2; CI installs it from npm and runs it on Node.js and Bun). Open the
service once:

<!-- snippet: examples/typescript/engineering-knowledge/src/knowledge.ts#open -->
```ts [src/knowledge.ts]
import {
  assertCommittedEvidence,
  createKnowledgeService,
  DEFAULT_POLICY,
  type KnowledgeService,
  NotCommittedEvidenceError,
  type SearchOutput,
} from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";

/** A lexical knowledge service over the worktree containing `dir`. No provider, no network. */
export async function openKnowledge(dir: string): Promise<KnowledgeService> {
  return createKnowledgeService({
    startDir: dir, // any directory inside the worktree
    sqlite: await runtimeSqlite(), // node:sqlite under Node, bun:sqlite under Bun
    policy: DEFAULT_POLICY, // docs/, README.md, AGENTS.md, CLAUDE.md
  });
}
```

Then search, and cite a result only when it is committed evidence. `citations` and `evidence`
are two small helpers defined in the same file,
[`src/knowledge.ts`](../../examples/typescript/engineering-knowledge/src/knowledge.ts):

<!-- snippet: examples/typescript/engineering-knowledge/src/main.ts#search -->
```ts [src/main.ts]
const built = knowledge.rebuild();
const { documents } = knowledge.status().index;
console.log(`indexed ${documents} documents (${built.freshness.status})`);

const found = knowledge.search({ query: "retry budget backoff jitter" });
for (const c of citations(found)) console.log(`  ${c.path} › ${c.heading} ${c.lines}`);
const cited = evidence(found);
console.log(`citable: ${typeof cited === "string" ? `no (${cited})` : cited.path}`);
```

<a id="limits"></a>

## Verify the result is citable

Only committed text at the indexed commit is evidence. Edit a document without committing it,
and search again:

```sh
echo "Draft: prices may be cached for ten minutes." >> docs/decisions/0001-widget-cache.md
npx comforge knowledge search "ten minutes" --json
```

The top result's `document`, shortened:

```text [output]
{"path":"docs/decisions/0001-widget-cache.md","gitState":"modified","committed":false, …}
```

The draft is found, but `committed: false` says it is not evidence yet. Once you commit it, the
same search reports `committed: true`. In TypeScript, `assertCommittedEvidence` refuses the draft
with the reason `working-tree-content`:

<!-- snippet: examples/typescript/engineering-knowledge/src/main.ts#freshness -->
```ts [src/main.ts]
// An edit that is not committed yet: the next search refreshes and finds it…
repo.write(DECISION, `${DOCUMENTS[DECISION]}${AMENDMENT}`);
const draft = knowledge.search({ query: "circuit breaker" });
const draftDoc = draft.results[0]?.document;
console.log(`after an edit: ${draftDoc?.path} is ${draftDoc?.gitState}`);
const refused = evidence(draft);
console.log(`citable: ${typeof refused === "string" ? `no (${refused})` : refused.path}`);

// …and once it is committed, the index vouches for the new HEAD.
const head = repo.commit("docs: circuit breaker amendment");
const after = evidence(knowledge.search({ query: "circuit breaker" }));
if (typeof after === "string") throw new Error(`expected citable evidence, got ${after}`);
console.log(`after the commit: citable ${after.path}, at HEAD: ${after.commit === head}`);
```

What this search does not do:
- It searches committed documents, not source code. For where code is and what it does, your
  agent's own search is faster and always current.
- A document records a decision as of when it was written. Check the code it names before
  trusting it.
- No benchmark has measured hybrid ranking; the guided campaign used lexical retrieval only.

<a id="lexical-by-default-hybrid-if-you-bring-a-provider"></a>

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `"error": "usage"`, "… is not inside a Git repository" | run outside a repository | `cd` into the repository; any subdirectory works |
| no result for a word you can see in a file | the file is outside the indexed paths, or the word differs ("chose" and "choose") | keep documents under `docs/`, or search with the document's own words; for paraphrases use [hybrid retrieval](hybrid-retrieval.md) |
| `not-available` | `@comforge/knowledge` is not installed next to the CLI | `npm install --save-dev --save-exact @comforge/knowledge` |
| `index-stale` | the index could not refresh to `HEAD` | rerun; `--allow-stale` answers from the older index, labelled `stale` |
| `index-busy` | another process is writing the index | rerun when it finishes |
| `fts5-unavailable` | the runtime's SQLite has no full-text search | use Node.js 22.18+ or Bun 1.4+ |

Every other code: [errors](../reference/errors.md).

## Next steps

- [Add hybrid retrieval](hybrid-retrieval.md) with your own embedding provider (TypeScript).
- [Set up your agent](../integrations/README.md) with the read-only MCP tools and skills.
- How the index works and what it stores: [engineering knowledge](../concepts/engineering-knowledge.md).
- The end-to-end script CI runs for this task: [recipe 12](../recipes/12-knowledge-retrieval.md).
