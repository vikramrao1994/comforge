# Add hybrid retrieval with your own embedding provider

Rank your repository's committed documents by meaning as well as by words: a search for
"memoize cost expiry" finds a note about caching prices for five minutes. You bring the
embedding provider. When it is missing, slow or failing, every search returns exactly the
lexical ranking.

```sh
npm install --save-exact @comforge/knowledge   # then: an embedder, embed(), searchHybrid()
```

## Before you begin

- **Interface:** TypeScript only. The stock `comforge` CLI and `comforge-mcp` server rank
  lexically and never embed; hybrid runs in a program or MCP host you write.
- **Runtime and package:** Node.js 22.18 or later, or Bun 1.4 or later, with
  `@comforge/knowledge` 0.1.2. The complete project for this page is
  [`examples/typescript/hybrid-retrieval`](../../examples/typescript/hybrid-retrieval/); CI
  installs it from npm and runs it on Node.js and Bun, and its output below is checked byte for
  byte.
- **Start from lexical search.** If you have not searched your documents yet, do
  [that first](find-decisions.md): hybrid adds to it, it does not replace it.
- **A provider and its credential.** The package defines the interface and never chooses or
  calls a provider by itself. Vectors are stored at 1536 dimensions (the format of
  `text-embedding-3-small`) in 0.1.x.
- **Cost and data.** Embedding sends each section's title, heading path and text to your
  provider; each hybrid search sends the query text. Secret-like values are redacted before the
  index stores any text, and archived documents are never embedded. Choose the provider, and its
  data-processing terms, as you would any processor of your repository's text.
- **Writes:** a vector file beside the index, in `.comforge/knowledge/` unless you name another.

## 1. Install the package

```sh
npm install --save-exact @comforge/knowledge
```

## 2. Write an adapter for your provider

An embedder is an object with `model`, `dimensions` and `embed(inputs)`. It returns one
`Float32Array` per input, in input order, and throws `EmbeddingProviderError` with a failure
class on any error. This adapter targets an OpenAI-compatible `/v1/embeddings` endpoint:

<!-- snippet: examples/typescript/hybrid-retrieval/src/embedder.ts#adapter -->
```ts [src/embedder.ts]
import { type Embedder, EmbeddingProviderError } from "@comforge/knowledge/semantic";

export interface ProviderConfig {
  url: string; // e.g. https://api.openai.com/v1/embeddings
  apiKey: string; // from the environment or a secret store, never from the repository
}

/** `text-embedding-3-small` at 1536 dimensions: the stored vector format of 0.1.x. */
export function providerEmbedder({ url, apiKey }: ProviderConfig): Embedder {
  const model = "text-embedding-3-small";
  const dimensions = 1536;
  return {
    model,
    dimensions,
    async embed(inputs, options) {
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model, input: inputs, dimensions }),
          signal: AbortSignal.timeout(options?.timeoutMs ?? 30_000),
        });
      } catch (e) {
        throw new EmbeddingProviderError(
          (e as Error).name === "TimeoutError" ? "timeout" : "network",
        );
      }
      if (response.status === 429) throw new EmbeddingProviderError("rate_limited", 429);
      if (!response.ok) throw new EmbeddingProviderError("http", response.status);
      const body = (await response.json()) as { data?: { embedding: number[] }[] };
      if (!Array.isArray(body.data) || body.data.length !== inputs.length)
        throw new EmbeddingProviderError("contract"); // never echo the response body
      return body.data.map((d) => Float32Array.from(d.embedding));
    },
  };
}
```

Two rules matter. **Honour `timeoutMs`**: the package passes 2,500 ms for a query embedding
and does not cancel the call itself, so an adapter that ignores it makes the search wait.
**Never put a response body in an error**: it can contain your input text.

## 3. Open a hybrid service

Pass the embedder to `createKnowledgeService`. Without one, nothing is contacted and every
search is lexical.

<!-- snippet: examples/typescript/hybrid-retrieval/src/knowledge.ts#open -->
```ts [src/knowledge.ts]
import { createKnowledgeService, DEFAULT_POLICY, type KnowledgeService } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import type { Embedder } from "@comforge/knowledge/semantic";

export async function openHybrid(dir: string, embedder: Embedder): Promise<KnowledgeService> {
  return createKnowledgeService({
    startDir: dir,
    sqlite: await runtimeSqlite(),
    policy: DEFAULT_POLICY,
    embedder, // without one, every search is lexical and nothing is contacted
  });
}
```

In your program, create it with
`openHybrid(process.cwd(), providerEmbedder({ url, apiKey: process.env.EMBEDDINGS_API_KEY ?? "" }))`.
The example passes a local stand-in embedder instead, so it runs offline.

## 4. Embed within a budget

`embedPlan()` says what is missing and what it would cost, without calling the provider.
`embed({ budgetUsd })` estimates the run (characters ÷ 4 at the list price) and throws
`EmbedBudgetExceededError` before any call when the estimate is over budget. The default budget
is $0.50.

<!-- snippet: examples/typescript/hybrid-retrieval/src/main.ts#embed -->
```ts [src/main.ts]
const knowledge = await openHybrid(repo.root, hashingEmbedder());
knowledge.rebuild();
const plan = knowledge.embedPlan(); // no provider call: what is missing and what it would cost
console.log(`plan: ${plan.missing} of ${plan.chunks} sections to embed`);
const run = await knowledge.embed({ budgetUsd: 0.01 }); // refused before any call if over budget
console.log(`embedded ${run.embedded} sections`);
```

```text [output]
plan: 4 of 4 sections to embed
embedded 4 sections
```

Vectors are content-addressed: a second `embed()` sends nothing for unchanged sections and
deletes the vectors of removed ones. Run it after the index refreshes, for example in the job
that already runs on merges to your base branch. A section added since the last `embed()` ranks
lexically until then.

## 5. Search

<!-- snippet: examples/typescript/hybrid-retrieval/src/main.ts#search -->
```ts [src/main.ts]
const hybrid = await knowledge.searchHybrid({ query });
console.log(`${knowledge.lastSearchMode()}: ${top(hybrid.results)}`);
```

```text [output]
hybrid: docs/decisions/0002-cache-expiry.md
```

`searchHybrid` fuses the semantic and lexical rankings. Exact ticket ids and paths still rank
first, because those matches rank ahead of fusion. `lastSearchMode()` says which ranking
answered.

## Verify the fallback

Take the provider away and search again. The answer must be identical to a lexical search:

<!-- snippet: examples/typescript/hybrid-retrieval/src/main.ts#fallback -->
```ts [src/main.ts]
const down = await openHybrid(repo.root, unavailableEmbedder());
const fallback = await down.searchHybrid({ query });
const lexical = down.search({ query });
const same = JSON.stringify(fallback.results) === JSON.stringify(lexical.results);
console.log(`provider down: ${down.lastSearchMode()}, identical to lexical search: ${same}`);
down.close();
```

```text [output]
provider down: lexical, identical to lexical search: true
```

The answer is the lexical ranking, byte for byte, whenever:
- the host's kill switch is set (`semanticDisabled: true`);
- the query is empty;
- there is no embedder, or no vectors;
- the query embedding throws (including the adapter's own timeout), or returns a vector shorter
  than the stored dimensions;
- the process has made more than 60 query embeddings in the last minute.

A provider failure never widens what is returned, and a search never errors because of it.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `lastSearchMode()` is `lexical` | one of the fallback conditions above | check the embedder is passed, `embed()` has run since the last refresh, and the adapter returns 1536 numbers per input |
| `EmbedBudgetExceededError` | the estimate exceeds `budgetUsd` | its `plan` says how many sections are missing; raise the budget or embed fewer documents (a narrower `policy`) |
| `EmbeddingProviderError` `not_configured` | the adapter has no key | set the key in the environment the host runs in |
| `EmbeddingProviderError` `rate_limited`, `http`, `timeout`, `network` | the provider refused or did not answer | retry `embed()` later; already-embedded sections are not sent again |
| `EmbeddingProviderError` `contract` | the response did not have one vector per input | check the endpoint and model; the error never contains the response body |
| searches wait 2.5 s or longer | the adapter ignores `timeoutMs` | pass `AbortSignal.timeout(options?.timeoutMs …)` to `fetch`, as in step 2 |

## Lexical or hybrid

| | Lexical (default) | Hybrid (optional) |
|---|---|---|
| Finds | ticket ids, paths, exact technical terms, error codes | the same, plus paraphrases and conceptual matches |
| Needs | nothing: no provider, no network, no vector store | your adapter and credential; a vector file beside the index |
| Cost | none | indexing at your provider's price (estimated and capped before calls); one query embedding per search |
| Latency | local SQLite | plus the query embedding; an adapter that honours `timeoutMs` falls back after 2.5 s |
| Data egress | none | section text when embedding, and queries at search time, to your provider |
| Runs in | the CLI, `comforge-mcp`, your program | your program, or your MCP host with `serviceSource(service, { hybrid: true })` |

No benchmark has measured hybrid ranking quality. The reference consumer's migration onto this
package returned 30 of 30 identical ranked answers over a frozen query set: parity with its
previous implementation, not evidence that hybrid beats lexical
([benchmarks](../benchmarks/README.md#measurements-from-the-reference-consumer)).

## Next steps

- Serve hybrid search to agents from your own MCP host: [remote HTTP MCP](../recipes/17-remote-http-mcp.md)
  and [host services](../concepts/host-services.md).
- What the index stores and how ranking works: [engineering knowledge](../concepts/engineering-knowledge.md).
- The end-to-end script CI runs, with a provider adapter against a local stub and every fallback
  case: [recipe 12](../recipes/12-knowledge-retrieval.md#3-hybrid-retrieval-with-an-injected-provider-and-its-fallback).
