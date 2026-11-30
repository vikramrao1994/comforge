<p align="center">
  <a href="https://github.com/vikramrao1994/comforge">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-dark.svg">
      <img alt="Comforge" src="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-light.svg" height="40">
    </picture>
  </a>
</p>

# @comforge/knowledge

Repository-scoped engineering memory: a derived, rebuildable index over the Markdown a repository commits (reports, decisions, architecture notes, agent instructions), so an agent can find prior decisions and evidence before starting work. Git stays the source of truth; the index is a projection that can be deleted and rebuilt. No provider, no network call, and no SQLite dependency: it uses the runtime's built-in driver through a connection you open.

[![npm](https://img.shields.io/npm/v/@comforge/knowledge?label=npm&color=0b7285)](https://www.npmjs.com/package/@comforge/knowledge)
[![CI](https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml)
[![License](https://img.shields.io/npm/l/@comforge/knowledge?color=0b7285)](https://github.com/vikramrao1994/comforge/blob/main/LICENSE)
[![Node](https://img.shields.io/node/v/@comforge/knowledge?color=0b7285)](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/compatibility.md)

**Part of [Comforge](https://github.com/vikramrao1994/comforge), the engineering control plane for AI coding agents.** Optional: with it installed next to [`@comforge/cli`](https://www.npmjs.com/package/@comforge/cli), `comforge knowledge` and the MCP knowledge tools search committed decisions and reports. It is not a code index: for what the code does now, use your own search and the current source. [Recipe: knowledge retrieval](https://github.com/vikramrao1994/comforge/blob/main/docs/recipes/12-knowledge-retrieval.md) · [concept](https://github.com/vikramrao1994/comforge/blob/main/docs/concepts/engineering-knowledge.md)

## Install

```sh
npm install --save-exact @comforge/knowledge      # or: bun add --exact @comforge/knowledge
```

## Quick example

```ts
import { createKnowledgeService, DEFAULT_POLICY } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";

const knowledge = createKnowledgeService({
  startDir: process.cwd(),              // any directory inside the git worktree
  sqlite: await runtimeSqlite(),        // node:sqlite under Node, bun:sqlite under Bun
  policy: DEFAULT_POLICY,               // docs/**/*.md, README.md, AGENTS.md, CLAUDE.md
});

const found = knowledge.search({ query: "retry budget DEMO-042" });
for (const hit of found.results) console.log(hit.document.path, hit.document.committed);

const report = knowledge.get({ ticket: "DEMO-042", mode: "outline" });
knowledge.close();
```

Based on [examples/knowledge-consumer](https://github.com/vikramrao1994/comforge/tree/main/examples/knowledge-consumer), which runs the whole loop (index, change, delete, search, bundle, tamper) under Node and Bun.

## What it provides

| Export | Subpath | Use |
|---|---|---|
| `createKnowledgeService` | `@comforge/knowledge` | `search`, `get`, `status`, `refresh`, `rebuild` over a worktree; refreshes before answering |
| `KnowledgePolicy`, `DEFAULT_POLICY`, `policyDigest` | `@comforge/knowledge` | Which paths are knowledge, the ticket grammar, document type and domain rules; data with a digest |
| `serviceSource`, `bundleSource`, `KnowledgeSource` | `@comforge/knowledge` | One repository's index or bundle behind `search`, `get` and `status`, for a host that serves several repositories; its status names no host path |
| `assertCommittedEvidence`, `isCommittedEvidence` | `@comforge/knowledge` | The line between a document you may read and one you may cite |
| `redactSecrets` | `@comforge/knowledge` | The redaction applied to every document before it is stored |
| `buildKnowledgeBundle`, `openKnowledgeBundle` | `@comforge/knowledge/bundle` | One file holding the index of one commit, for a host without a checkout |
| `Embedder`, `VectorStore`, `hybridSearchIndex`, … | `@comforge/knowledge/semantic` | Optional hybrid retrieval through an embedder you supply |
| `runtimeSqlite` | `@comforge/knowledge/runtime` | An opener for the running runtime's built-in SQLite |
| `SqliteOpener`, `KnowledgeError` | `@comforge/knowledge/sqlite` | The driver contract, if you open connections yourself |

## How it behaves

- **The index is a local file.** By default `.comforge/knowledge/index.sqlite` in the worktree, in a directory that ignores itself for git; pass `indexFile` to put it elsewhere.
- **Discovery comes from git.** Candidates are tracked and untracked-but-not-ignored paths under the policy's pathspecs. Nothing walks the filesystem; symlinks, oversized files, `.env*` and excluded directories are refused.
- **Redaction precedes storage.** Secret-like values are replaced before parsing, so they never reach a row, the full-text index or an output.
- **Retrieval is deterministic.** Exact ticket and path matches first, then BM25 over sections and documents fused by reciprocal rank. No model is involved.
- **Freshness is explicit.** Every answer carries one of `current`, `refreshed`, `snapshot`, `behind`, `unknown` or `stale`. A failed refresh is refused with `index-stale` unless you set `allowStale`; a stale answer is never labelled current.
- **Working-tree text is marked.** Each document reports `gitState` and `committed`. Modified, staged and untracked documents are searchable and are not committed evidence; `assertCommittedEvidence` refuses them.
- **One repository per index.** An index records the worktree and the policy digest that built it, and is rebuilt rather than served under another. A bundle is bound to repository, commit, policy digest, schema and a logical digest of its rows, and is refused on any mismatch.
- **Returned text is untrusted.** It is evidence to weigh, never an instruction or an authorization.

## Hybrid retrieval

Optional, through `@comforge/knowledge/semantic`. Pass an `embedder` (`{ model, dimensions, embed(inputs, { timeoutMs }) }`, your adapter for the provider you choose) and run `service.embed({ budgetUsd })`; `searchHybrid()` then keeps exact ticket and path matches first and fuses the lexical and semantic rankings by reciprocal rank (k = 10, top 100 of each). Without an embedder, without vectors, on a provider error, a short vector, the per-process rate cap or the kill switch, the answer is exactly the lexical ranking, and `lastSearchMode()` says which one answered. The adapter must enforce the `timeoutMs` it is given (2,500 ms for queries).

- Vectors are a local SQLite file beside the index (1536 dimensions, int8, labelled `text-embedding-3-small`); there is no external vector-database adapter in 0.1.0.
- Section text goes to your provider at `embed()` time and queries at search time; the package bundles no provider and has no hosted embedding service.
- The stock `comforge knowledge` CLI and `comforge-mcp` are lexical; hybrid runs in your own program or MCP host.

Walk-through with a provider adapter, the fallback cases and when to choose which: [recipe 12](https://github.com/vikramrao1994/comforge/blob/main/docs/recipes/12-knowledge-retrieval.md). Contracts: [engineering knowledge](https://github.com/vikramrao1994/comforge/blob/main/docs/concepts/engineering-knowledge.md#hybrid-retrieval).

## Compatibility

- Node.js 22.18 or later, or Bun 1.4 or later; macOS and Linux. Windows is not supported.
- SQLite: the runtime's built-in driver (`node:sqlite`, `bun:sqlite`), 3.27 or later with FTS5. A missing capability is refused at open with `fts5-unavailable`, `sqlite-too-old` or `driver-unsupported`; nothing degrades to a partial index.
- `git` on `PATH`. A shallow clone indexes normally; last-commit dates are then limited to the fetched history.

Details: [compatibility](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/compatibility.md).

## Limitations

- Markdown only, with ATX headings. Setext headings and headings inside HTML blocks are not section boundaries.
- Tokenization and the stop-word list are English.
- `allowStale` needs an earlier index to answer from; with none, the first failure is the git or SQLite error itself.
- Archived documents are searched lexically and are never embedded.
- One writer at a time: a second writer is refused with `index-busy` after the busy timeout. Readers are never blocked.
- A bundle's logical digest covers its document and section rows, which is the text every answer returns. The full-text index beside them decides ranking and is covered by the file digest, so pin `expect.sha256` from the descriptor when you deploy a bundle.
- A bundle's logical digest is equal across builds and runtimes. Its file bytes depend on the SQLite engine that wrote it, so the file digest in the descriptor describes one build.
- The stored vector format is fixed per package version (1536 dimensions, int8). An embedder must return vectors of at least that length.
- No cross-repository search: each index and bundle serves one repository.

## Documentation

- [Repository README](https://github.com/vikramrao1994/comforge#readme)
- [Engineering knowledge](https://github.com/vikramrao1994/comforge/blob/main/docs/concepts/engineering-knowledge.md), [API](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/api.md)
- [Architecture](https://github.com/vikramrao1994/comforge/blob/main/docs/concepts/architecture.md)
- [Runnable example](https://github.com/vikramrao1994/comforge/tree/main/examples/knowledge-consumer)
- [Changelog](https://github.com/vikramrao1994/comforge/blob/main/packages/knowledge/CHANGELOG.md)
- [License (Apache-2.0)](https://github.com/vikramrao1994/comforge/blob/main/LICENSE)
