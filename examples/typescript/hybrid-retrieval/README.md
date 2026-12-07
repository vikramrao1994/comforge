# Hybrid retrieval (TypeScript)

Rank a repository's committed documents by meaning as well as by words, with the embedding
provider you choose, a spending budget checked before any call, and an exact fallback to the
lexical ranking when the provider fails, from your own TypeScript, with `@comforge/knowledge`.
The recipe that explains the trade-offs:
[find prior decisions](../../../docs/recipes/12-knowledge-retrieval.md).

| | |
|---|---|
| Packages | `@comforge/knowledge` 0.1.2 (published) |
| Runtime | Node.js ≥ 22.18 (type stripping, `node:sqlite`) or Bun ≥ 1.4 (`bun:sqlite`); Git on `PATH` |
| Side effects | a temporary Git repository, its index and its vectors, removed at the end; no network, no credential |
| With a real provider | an embeddings endpoint and its key in the environment; the adapter is in `src/embedder.ts` |

```sh
npm install
npm run typecheck
npm start            # or: bun src/main.ts
```

| File | Role |
|---|---|
| [`src/embedder.ts`](src/embedder.ts) | the integration code you reuse: a typed `Embedder` adapter for an OpenAI-compatible endpoint (defined, not called here) |
| [`src/knowledge.ts`](src/knowledge.ts) | opening a hybrid service with your embedder |
| [`src/main.ts`](src/main.ts) | the scenario: plan and embed within a budget, hybrid search, a refused over-budget run, a provider outage |
| [`src/fixture.ts`](src/fixture.ts) | synthetic parts: a disposable repository and a local hashing stand-in embedder whose ranking is meaningless |

The package never chooses, configures or calls a provider: it calls the `Embedder` you pass.
Vectors are stored as `text-embedding-3-small` at 1536 dimensions in 0.1.x; an embedder for
another model must still return 1536 numbers, and its vectors are not comparable with that
model's. Without an embedder, every search is lexical. Plain lexical search with citations is
the [engineering knowledge](../engineering-knowledge/) example.

Expected output: [`expected-output.txt`](expected-output.txt). CI runs this example against the
published package and compares its output byte for byte (`bun run examples`).
