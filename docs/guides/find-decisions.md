# Find past decisions

Your repository already holds its reasons: decision records, design notes, post-incident
reports, the write-up of the trial that settled an argument. An agent that reads them before
changing code stops reopening settled questions.

![Terminal recording: a search for why prices are not cached for an hour returns the decision record and the trial report, then only the rejected-alternatives section is read](../assets/demos/decision-search.svg)

## Search and cite

```sh
npx comforge knowledge search "why not cache prices for an hour"
npx comforge knowledge get --path docs/decisions/0004-price-cache.md --section "Rejected alternatives"
```

Search ranks documents and their sections. Each result says:
- which file and section it is;
- whether that text is committed (only committed text is citable evidence);
- which commit last changed it;
- how fresh the index is.

`get` returns one section or an outline, so an agent reads 250 bytes instead of a whole report.

Over MCP the same calls are `comforge_knowledge_search` and `comforge_knowledge_get`. With
`comforge agent install --client claude-code` your agent also gets a history skill that tells it
when to search ([recipe 15](../recipes/15-agent-setup-and-compact-reads.md)).

## Lexical by default, hybrid if you bring a provider

The CLI and the MCP server rank with SQLite full-text search. That finds ticket ids, paths,
error codes and exact terms, offline, with nothing else to run.

For paraphrases ("stale prices at checkout" finding "a one-hour cache showed old prices"), embed
the documents with a provider you choose, through the SDK:

- pass an `embedder` (`model`, `dimensions`, `embed(inputs)`) to `createKnowledgeService`;
- call `searchHybrid`, which fuses semantic and lexical ranking;
- if the provider is missing, slow, failing or switched off, the answer is the exact lexical
  one, and `lastSearchMode()` says so.

Section text and queries go to that provider, so choose it as you would any data processor.
Vectors stay in a local SQLite file. The stock `comforge` CLI and `comforge-mcp` do not embed:
hybrid exists only in a host program you write.

[Hybrid demo](../demos/hybrid-sdk.md) (with a stand-in embedder) ·
[recipe 12](../recipes/12-knowledge-retrieval.md) (a provider adapter, budget and fallback) ·
[concept](../concepts/engineering-knowledge.md)

## In TypeScript

The SDK path is the one that can be hybrid: [`examples/typescript/engineering-knowledge`](../../examples/typescript/engineering-knowledge/) (`@comforge/knowledge` 0.1.1; Node.js ≥ 22.18 or Bun ≥ 1.4; CI installs it from npm and runs it on both)
and [`examples/typescript/hybrid-retrieval`](../../examples/typescript/hybrid-retrieval/).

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

## Limits

- It searches committed documents, not source code. For where code is and what it does, your
  agent's own search is faster and always current.
- A document records a decision when it was written. Check the code it names before trusting
  it.
- No benchmark has measured hybrid ranking. The guided campaign used lexical retrieval only.
