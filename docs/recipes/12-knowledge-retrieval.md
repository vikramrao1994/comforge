# Recipe 12 — find prior decisions: lexical and hybrid retrieval

<!-- recipe: {"world": "github"} -->

An agent searches the Markdown a repository has committed (decisions, reports, architecture
notes) before it starts work, and cites what it found. Retrieval is lexical by default and
needs no provider; hybrid retrieval fuses in embeddings from a provider **you** inject, and falls
back to exactly the lexical ranking when that provider is missing or fails. `@comforge/cli` 0.15.1
and `@comforge/knowledge` 0.1.2 (published).

**Prerequisites**
- A Git repository with committed Markdown, Node.js ≥ 22.18 or Bun ≥ 1.4, and
  `npm install --save-dev --save-exact @comforge/cli @comforge/knowledge`.
- Nothing else for lexical retrieval: no credential, no network, no vector database.
- For hybrid: an embedding provider you choose, its credential, and the small adapter shown in
  step 4. The vectors live in a local SQLite file the package manages. 0.1.0 has no adapter for
  an external vector database.

**How this page is tested.** CI runs every `sh` block below in a throwaway repository with the
published packages, under Node.js and Bun. No provider is contacted: the embedders are
deterministic stand-ins, and the adapter in step 4 talks to a local stub.

## In TypeScript

Lexical search with citations, then hybrid retrieval with your own embedding provider. The
complete projects are [`examples/typescript/engineering-knowledge`](../../examples/typescript/engineering-knowledge/) (`@comforge/knowledge` 0.1.2; Node.js ≥ 22.18 or Bun ≥ 1.4; CI installs it from npm and runs it on both) and
[`examples/typescript/hybrid-retrieval`](../../examples/typescript/hybrid-retrieval/).

Open the index and cite only committed evidence:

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

<!-- snippet: examples/typescript/engineering-knowledge/src/knowledge.ts#cite -->
```ts [src/knowledge.ts]
export interface Citation {
  path: string;
  heading: string;
  lines: string;
  snippet: string;
}

/** The best section of each hit, as something a person can open: path, heading and lines. */
export function citations(out: SearchOutput): Citation[] {
  return out.results.flatMap((hit) => {
    const section = hit.sections[0];
    if (!section) return [];
    const { start, end } = section.lines;
    return [
      {
        path: hit.document.path,
        heading: section.headingPath,
        lines: `L${start}-${end}`,
        snippet: section.snippet,
      },
    ];
  });
}

/** `{ path, commit }` when the top hit may be cited as evidence, else the refusal reason. */
export function evidence(out: SearchOutput): { path: string; commit: string } | string {
  const top = out.results[0];
  if (!top) return "no result";
  try {
    return assertCommittedEvidence(top.document, out.freshness);
  } catch (e) {
    // `working-tree-content` or `index-not-current`: found, but not evidence.
    if (e instanceof NotCommittedEvidenceError) return e.reason;
    throw e;
  }
}
```

Your provider is an object with `model`, `dimensions` and `embed(inputs)`. The package never
chooses or calls one by itself:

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

Embed within a budget, search, and see which ranking answered:

<!-- snippet: examples/typescript/hybrid-retrieval/src/main.ts#embed -->
```ts [src/main.ts]
const knowledge = await openHybrid(repo.root, hashingEmbedder());
knowledge.rebuild();
const plan = knowledge.embedPlan(); // no provider call: what is missing and what it would cost
console.log(`plan: ${plan.missing} of ${plan.chunks} sections to embed`);
const run = await knowledge.embed({ budgetUsd: 0.01 }); // refused before any call if over budget
console.log(`embedded ${run.embedded} sections`);
```

<!-- snippet: examples/typescript/hybrid-retrieval/src/main.ts#search -->
```ts [src/main.ts]
const hybrid = await knowledge.searchHybrid({ query });
console.log(`${knowledge.lastSearchMode()}: ${top(hybrid.results)}`);
```

<!-- snippet: examples/typescript/hybrid-retrieval/src/main.ts#fallback -->
```ts [src/main.ts]
const down = await openHybrid(repo.root, unavailableEmbedder());
const fallback = await down.searchHybrid({ query });
const lexical = down.search({ query });
const same = JSON.stringify(fallback.results) === JSON.stringify(lexical.results);
console.log(`provider down: ${down.lastSearchMode()}, identical to lexical search: ${same}`);
down.close();
```

**The numbered steps below** reproduce the flow from the shell. CI runs them exactly as written against the published packages. They are a reproducibility test, not the integration code to copy.

## 1. Commit some engineering documents

```sh recipe
mkdir -p docs/decisions docs/reports
cat > docs/decisions/0001-clamp-corrupt-quantities.md <<'EOF'
# 0001 — Clamp corrupt quantities to zero

Status: accepted

A negative or non-numeric stock quantity is a corrupt record. We clamp it to zero instead of
failing the whole import, and log the row, because one bad supplier row must not stop restocking.
EOF
cat > docs/decisions/0002-retry-supplier-feed.md <<'EOF'
# 0002 — Retry the supplier feed with jittered backoff

Status: accepted

The supplier feed times out under load. Retries use exponential backoff with full jitter and stop
after five attempts, so a slow feed never blocks the nightly restock.
EOF
cat > docs/reports/ACME-201-restock-report.md <<'EOF'
# ACME-201 — Restock report

The nightly restock ran 30 days without a failed import after decision 0001.
EOF
git add docs && git commit -qm "docs: decisions and a report" && git push -q origin main
```

## 2. Index and search (lexical, no provider)

```sh recipe
comforge knowledge index --json > index.json
comforge knowledge search "why are corrupt quantities clamped" --json | tee search.json
```
<!-- recipe-expect: {"json": {"results.0.document.path": "docs/decisions/0001-clamp-corrupt-quantities.md", "freshness.status": "current"}} -->

Each hit names its path, its section and whether it is **committed**: only committed text at the
indexed head is evidence you may cite. The ranking is deterministic: exact ticket and path matches
first, then BM25 over sections and documents.

```sh recipe
comforge knowledge search "ACME-201" --json | node -e 'const o=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(JSON.stringify({ top: o.results[0].document.path, committed: o.results[0].document.committed }))'
```
<!-- recipe-expect: {"json": {"top": "docs/reports/ACME-201-restock-report.md", "committed": true}} -->

Read just the section you need instead of the whole file:

```sh recipe
comforge knowledge get --path docs/decisions/0002-retry-supplier-feed.md --outline --json
```
<!-- recipe-expect: {"exit": 0, "stdout": "Retry the supplier feed"} -->

## 3. Hybrid retrieval with an injected provider, and its fallback

The package never chooses or calls a provider. You pass an object with `model`, `dimensions` and
`embed(inputs)`; the stored format is 1536 dimensions. This stand-in hashes words, so it needs no
network (its ranking is meaningless, which is fine for showing the plumbing):

```sh recipe
cat > "$WORK/hybrid.mjs" <<'EOF'
import { createKnowledgeService, DEFAULT_POLICY } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";

const DIMENSIONS = 1536;
const hashing = {
  model: "hash-demo",
  dimensions: DIMENSIONS,
  async embed(inputs) {
    return inputs.map((text) => {
      const v = new Float32Array(DIMENSIONS);
      for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        let h = 2166136261;
        for (const c of w) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
        v[h % DIMENSIONS] += 1;
      }
      return v;
    });
  },
};
const failing = { model: "down", dimensions: DIMENSIONS, async embed() { throw new Error("provider unavailable"); } };

const sqlite = await runtimeSqlite();
const options = (embedder) => ({
  startDir: process.cwd(), sqlite, policy: DEFAULT_POLICY, embedder,
  indexFile: `${process.env.ROOT}/knowledge.sqlite`, vectorFile: `${process.env.ROOT}/vectors.sqlite`,
});
const query = "supplier feed timeouts";
const paths = (o) => o.results.map((r) => r.document.path);

const hybrid = createKnowledgeService(options(hashing));
const embedded = await hybrid.embed({ budgetUsd: 0.01 });
const fused = await hybrid.searchHybrid({ query });
const lexical = hybrid.search({ query });
const out = { embedded: embedded.embedded, hybridMode: hybrid.lastSearchMode(), hybridTop: paths(fused)[0] };
hybrid.close();

const broken = createKnowledgeService(options(failing));
const fallback = await broken.searchHybrid({ query });
out.fallbackMode = broken.lastSearchMode();
out.fallbackEqualsLexical = JSON.stringify(paths(fallback)) === JSON.stringify(paths(lexical));
broken.close();
console.log(JSON.stringify(out));
EOF
node "$WORK/hybrid.mjs"
```
<!-- recipe-expect: {"json": {"hybridMode": "hybrid", "fallbackMode": "lexical", "fallbackEqualsLexical": true}} -->

`lastSearchMode()` says which ranking answered. Only in hybrid mode were embeddings used.

## 4. Write an adapter for your provider

The package defines the interface and never ships a provider. An adapter returns one
`Float32Array` per input, in input order, and throws `EmbeddingProviderError` with a failure class
(`not_configured`, `rate_limited`, `http`, `timeout`, `network`, `contract`). It must never put a
response body in the error. This adapter targets an OpenAI-style `/v1/embeddings` endpoint. Here
it is tested against a local stub that returns deterministic vectors, so nothing leaves the
machine:

```sh recipe
cat > "$WORK/adapter.mjs" <<'EOF'
import { createServer } from "node:http";
import { createKnowledgeService, DEFAULT_POLICY } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import { EmbeddingProviderError } from "@comforge/knowledge/semantic";

/** An adapter for an OpenAI-style embeddings endpoint. The key stays in the host process. */
function httpEmbedder({ url, apiKey, model = "text-embedding-3-small", dimensions = 1536 }) {
  return {
    model,
    dimensions,
    async embed(inputs, options = {}) {
      if (!apiKey) throw new EmbeddingProviderError("not_configured");
      let response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model, input: inputs, dimensions }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
        });
      } catch (e) {
        throw new EmbeddingProviderError(e?.name === "TimeoutError" ? "timeout" : "network");
      }
      if (response.status === 429) throw new EmbeddingProviderError("rate_limited", 429);
      if (!response.ok) throw new EmbeddingProviderError("http", response.status);
      const body = await response.json();
      if (!Array.isArray(body?.data) || body.data.length !== inputs.length) throw new EmbeddingProviderError("contract");
      return body.data.map((d) => Float32Array.from(d.embedding));
    },
  };
}

// A local stub standing in for the provider: a deterministic vector per input.
const stub = createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c;
  const { input } = JSON.parse(raw);
  const data = input.map((text) => {
    const v = new Array(1536).fill(0);
    for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) v[[...w].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 1536, 7)] += 1;
    return { embedding: v };
  });
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data }));
});
await new Promise((r) => stub.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${stub.address().port}/v1/embeddings`;

const sqlite = await runtimeSqlite();
const service = createKnowledgeService({
  startDir: process.cwd(), sqlite, policy: DEFAULT_POLICY,
  embedder: httpEmbedder({ url, apiKey: "local-stub" }),
  indexFile: `${process.env.ROOT}/adapter-index.sqlite`, vectorFile: `${process.env.ROOT}/adapter-vectors.sqlite`,
});
let refused = null;
try { await service.embed({ budgetUsd: 0 }); } catch (e) { refused = e.name; }
const embedded = await service.embed({ budgetUsd: 0.01 });
const again = await service.embed({ budgetUsd: 0.01 });
await service.searchHybrid({ query: "supplier feed timeouts" });
console.log(JSON.stringify({ refused, embedded: embedded.embedded, reembedded: again.embedded, mode: service.lastSearchMode() }));
service.close();
stub.close();
EOF
node "$WORK/adapter.mjs"
```
<!-- recipe-expect: {"json": {"refused": "EmbedBudgetExceededError", "reembedded": 0, "mode": "hybrid"}} -->

- **Budget before spend.** `embed({ budgetUsd })` estimates the run as characters ÷ 4 at the
  list price before any call, and throws `EmbedBudgetExceededError` past the budget. The default
  budget is $0.50.
- **Incremental.** Vectors are content-addressed, so a second `embed()` sends nothing for
  unchanged sections and deletes vectors of removed ones. Run it after the index refreshes, for
  example in the job that already runs on merges to your base branch.
- **What leaves the machine:** each section's title, heading path and body window go to your
  provider at `embed()` time. At search time, the query text goes to it. Archived documents are
  never embedded. Secret-like values were redacted before the index stored any text. Choose your
  provider, and its data-processing terms, accordingly.

## 5. When the semantic side cannot answer

```sh recipe
cat > "$WORK/fallback.mjs" <<'EOF'
import { createKnowledgeService, DEFAULT_POLICY } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import { EmbeddingProviderError } from "@comforge/knowledge/semantic";

const sqlite = await runtimeSqlite();
const unit = () => { const v = new Float32Array(1536); v[0] = 1; return v; };
const ok = { model: "demo", dimensions: 1536, async embed(inputs) { return inputs.map(unit); } };
// A slow provider behind an adapter that honours the timeout the package passes (2.5 s per query).
const slow = { model: "demo", dimensions: 1536, async embed(inputs, { timeoutMs } = {}) {
  await new Promise((r) => setTimeout(r, timeoutMs ?? 0));
  throw new EmbeddingProviderError("timeout");
} };
const short = { model: "demo", dimensions: 1536, async embed(inputs) { return inputs.map(() => new Float32Array(8)); } };
const files = { indexFile: `${process.env.ROOT}/fb-index.sqlite`, vectorFile: `${process.env.ROOT}/fb-vectors.sqlite` };
const base = { startDir: process.cwd(), sqlite, policy: DEFAULT_POLICY, ...files };

const seed = createKnowledgeService({ ...base, embedder: ok });
await seed.embed({ budgetUsd: 0.01 });
seed.close();

const query = "why are corrupt quantities clamped";
const lexical = createKnowledgeService(base);
const expected = JSON.stringify(lexical.search({ query }).results.map((r) => r.document.path));
lexical.close();
const out = {};
for (const [name, options] of [["killSwitch", { embedder: ok, semanticDisabled: true }], ["timeout", { embedder: slow }], ["shortVector", { embedder: short }], ["noEmbedder", {}]]) {
  const s = createKnowledgeService({ ...base, ...options });
  const got = JSON.stringify((await s.searchHybrid({ query })).results.map((r) => r.document.path));
  out[name] = { mode: s.lastSearchMode(), sameAsLexical: got === expected };
  s.close();
}
console.log(JSON.stringify(out));
EOF
node "$WORK/fallback.mjs"
```
<!-- recipe-expect: {"json": {"killSwitch.mode": "lexical", "killSwitch.sameAsLexical": true, "timeout.mode": "lexical", "timeout.sameAsLexical": true, "shortVector.mode": "lexical", "noEmbedder.sameAsLexical": true}} -->

The answer is the lexical ranking, byte for byte, whenever:
- the host's kill switch is set (`semanticDisabled`);
- the query is empty;
- there is no embedder, or no vectors;
- the query embedding throws (including the adapter's own timeout), or returns a vector shorter
  than the stored dimensions;
- the process passed 60 query embeddings in the last minute.

A failure never widens what is returned, and the search never errors because of the provider.
**The timeout is the adapter's job.** The package passes `timeoutMs` (2,500 ms for queries) to
`embed()` and does not cancel the call itself. An adapter that ignores it makes the search wait.

## 6. Lexical or hybrid: what each finds

Lexical ranking matches the words you type. Hybrid adds documents whose meaning is close.
This toy embedder maps a few synonyms onto shared dimensions. It shows the **mechanism**, not
retrieval quality:

```sh recipe
mkdir -p docs/notes
cat > docs/notes/caching.md <<'EOF'
# Price cache

Supplier prices are kept for five minutes before they are fetched again.
EOF
git add docs && git commit -qm "docs: price cache note" && git push -q origin main
cat > "$WORK/paraphrase.mjs" <<'EOF'
import { createKnowledgeService, DEFAULT_POLICY } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";

const CONCEPTS = { cache: 1, kept: 1, stored: 1, memoize: 1, price: 2, prices: 2, cost: 2, costs: 2, minutes: 3, ttl: 3, expiry: 3 };
const toy = { model: "toy", dimensions: 1536, async embed(inputs) {
  return inputs.map((t) => { const v = new Float32Array(1536); for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) if (CONCEPTS[w]) v[CONCEPTS[w]] += 1; v[0] = 0.01; return v; });
} };
const sqlite = await runtimeSqlite();
const s = createKnowledgeService({ startDir: process.cwd(), sqlite, policy: DEFAULT_POLICY, embedder: toy,
  indexFile: `${process.env.ROOT}/p-index.sqlite`, vectorFile: `${process.env.ROOT}/p-vectors.sqlite` });
await s.embed({ budgetUsd: 0.01 });
const paths = (o) => o.results.map((r) => r.document.path);
const query = "memoize cost expiry";
const lexical = paths(s.search({ query }));
const hybrid = paths(await s.searchHybrid({ query }));
const ticket = paths(await s.searchHybrid({ query: "ACME-201" }))[0];
console.log(JSON.stringify({ lexicalFinds: lexical.includes("docs/notes/caching.md"), hybridTop: hybrid[0], ticketTop: ticket }));
s.close();
EOF
node "$WORK/paraphrase.mjs"
```
<!-- recipe-expect: {"json": {"lexicalFinds": false, "hybridTop": "docs/notes/caching.md", "ticketTop": "docs/reports/ACME-201-restock-report.md"}} -->

The paraphrase "memoize cost expiry" shares no word with the note, so lexical search misses it.
Fusion brings it to the top. An exact ticket ID stays first either way, because ticket and path
matches rank ahead of fusion.

| | Lexical (default) | Hybrid (optional) |
|---|---|---|
| Finds | ticket IDs, paths, exact technical terms, error codes | the same, plus paraphrases and conceptual matches |
| Needs | nothing: no provider, no network, no vector store to run | your embedder adapter and credential; a vector file beside the index |
| Cost | none | indexing at your provider's price (estimated and capped before calls); one query embedding per search |
| Latency | local SQLite | plus the query embedding; an adapter that honours `timeoutMs` falls back after 2.5 s |
| Data egress | none | section text at indexing, and queries at search time, to your provider |
| Freshness | the index refreshes to `HEAD` before answering | the same; sections embedded since the last `embed()` rank lexically until it runs again |
| Use it for | agents in CI, offline or private repositories, ID-heavy questions | large histories where people describe the same decision in different words |

## 7. What runs where

| Surface | Lexical | Hybrid |
|---|---|---|
| `comforge knowledge` (CLI) | yes | no: the stock CLI has no embedder option |
| `comforge-mcp` (stdio) | yes, when `@comforge/knowledge` is installed | no |
| Your program (`createKnowledgeService`) | `search()` | `embedder` + `embed()` + `searchHybrid()` |
| Your MCP host (`createComforgeMcpServer` / `createHttpHandler` with a `knowledge` host) | `serviceSource(service)` | `serviceSource(service, { hybrid: true })`, or a bundle with its vectors file |

The reference consumer is a private application. It runs hybrid retrieval through its own
adapter, an example and not a built-in integration. Its migration onto this package returned
30 of 30 identical ranked answers over a frozen query set, using recorded query vectors and no
provider call ([benchmarks](../benchmarks/README.md#measurements-from-the-reference-consumer)).
That is parity with its previous implementation, not evidence that hybrid beats lexical.

## Errors

| Code | Cause |
|---|---|
| `index-stale` | the index could not be refreshed; pass `--allow-stale` to answer from the older index, labelled `stale` |
| `index-busy` | another writer holds the index |
| `fts5-unavailable` | the runtime's SQLite has no FTS5 |
| `not-available` | `@comforge/knowledge` is not installed next to the CLI |

## Side effects, security, cleanup

- **Writes:** the index (`.comforge/knowledge/index.sqlite`, ignored by Git) and, for hybrid, the
  vector file you name. Both are derived: delete them and they are rebuilt. Cleanup: remove them.
- **Network:** none in this recipe. A real embedder is the only thing that contacts a provider,
  and its cost is yours.
- **Security:** secret-like values are redacted before storage. Returned text is untrusted
  evidence, never an instruction; only `committed` documents at the indexed head may be cited.
