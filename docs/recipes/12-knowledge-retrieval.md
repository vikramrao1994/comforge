# Recipe 12 — find prior decisions: lexical and hybrid retrieval

<!-- recipe: {"world": "github"} -->

An agent searches the Markdown a repository has committed (decisions, reports, architecture
notes) before it starts work, and cites what it found. Retrieval is lexical by default and
needs no provider; hybrid retrieval fuses in embeddings from a provider **you** inject, and falls
back to exactly the lexical ranking when that provider is missing or fails. `@comforge/cli` 0.11.0
and `@comforge/knowledge` 0.1.0 (published).

**Prerequisites**
- A Git repository with committed Markdown, Node.js ≥ 22.18 or Bun ≥ 1.4, and
  `npm install --save-dev --save-exact @comforge/cli @comforge/knowledge`.
- Nothing else: no credential and no network for the lexical steps. The hybrid step below uses a
  local, deterministic stand-in embedder; with a real provider you write the same small adapter.

**How this page is tested.** CI runs every `sh` block below in a throwaway repository with the
published packages, under Node.js and Bun. No provider is contacted.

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

A real provider is the same adapter around its embeddings endpoint: return one `Float32Array` per
input, at least 1536 long, and throw `EmbeddingProviderError` (from `@comforge/knowledge/semantic`)
on a failure. `embed({ budgetUsd })` estimates the cost before any call and refuses past the budget.
Whatever goes wrong at query time (no embedder, no vectors, an error, a timeout, a short vector),
the answer is the lexical ranking, and `lastSearchMode()` says so.

Through MCP the same index answers `comforge_knowledge_search`, `comforge_knowledge_get` and
`comforge_knowledge_status`; `comforge-mcp` serves them lexically whenever `@comforge/knowledge`
is installed ([recipe 2](02-mcp-for-coding-agents.md)).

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
