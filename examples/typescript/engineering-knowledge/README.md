# Engineering knowledge (TypeScript)

Find the decision or report behind a question in a repository's committed Markdown, cite the
exact section, and refuse to cite text that is not committed, from your own TypeScript, with
`@comforge/knowledge`. The recipe that explains it:
[find prior decisions](../../../docs/recipes/12-knowledge-retrieval.md).

| | |
|---|---|
| Packages | `@comforge/knowledge` 0.1.1 (published) |
| Runtime | Node.js ≥ 22.18 (type stripping, `node:sqlite`) or Bun ≥ 1.4 (`bun:sqlite`); Git on `PATH` |
| Side effects | a temporary Git repository and its index, removed at the end; no network, no provider, no credential |

```sh
npm install
npm run typecheck
npm start            # or: bun src/main.ts
```

| File | Role |
|---|---|
| [`src/knowledge.ts`](src/knowledge.ts) | the integration code you reuse: open a lexical service, turn hits into citations, check that a hit may be cited |
| [`src/main.ts`](src/main.ts) | the scenario: index, search, an uncommitted edit that is found but not citable, the commit that makes it citable |
| [`src/fixture.ts`](src/fixture.ts) | a synthetic, disposable repository with invented documents; not needed in a real project |

Search here is lexical (BM25 over sections), deterministic and offline. Ranking by meaning, with
an embedding provider you supply, is the [hybrid retrieval](../hybrid-retrieval/) example.

Expected output: [`expected-output.txt`](expected-output.txt). CI runs this example against the
published package and compares its output byte for byte (`bun run examples`).
