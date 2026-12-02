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

## Limits

- It searches committed documents, not source code. For where code is and what it does, your
  agent's own search is faster and always current.
- A document records a decision when it was written. Check the code it names before trusting
  it.
- No benchmark has measured hybrid ranking. The guided campaign used lexical retrieval only.
