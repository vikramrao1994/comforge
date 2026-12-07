# 0009 — Remote engineering knowledge runs on Cloudflare Workers, in a Durable Object's SQLite

Status: accepted.

Deployment, the Cloudflare account and plan, the domain and the secrets are owner actions that
this decision does not take.

Comforge's own committed engineering knowledge is served to authorized agents through a private,
read-only remote MCP endpoint (proposed `https://mcp.comforge.dev/mcp`), from
[`apps/knowledge-mcp`](../../apps/knowledge-mcp/README.md): a Worker separate from the website, with
its own lockfile, configuration, CI job and deployment.

## What was measured

Each candidate ran in workerd (`wrangler dev`, compatibility date 2026-12-01, `nodejs_compat`)
against a bundle of this repository built by the published `@comforge/knowledge` 0.1.1 (111
documents, 715 sections, 1.9 MB). Probes:
[`apps/knowledge-mcp/spike`](../../apps/knowledge-mcp/spike/README.md).

| Candidate | Result |
|---|---|
| Native SQLite (`node:sqlite`, `bun:sqlite`) | Not in Workers. |
| Official SQLite WebAssembly build (FTS5 included), in memory | Correct under Bun and Node (0 differences on the frozen queries), refused by Workers: it generates WebAssembly at runtime to install callbacks ("Wasm code generation disallowed by embedder"). Rejected. |
| `sql.js` 1.17.0 | No FTS5. Rejected. |
| D1 | The binding is asynchronous; the published `SqliteOpener` is synchronous, so using it would mean a second query layer beside the published ranking. Rejected. |
| R2 with a portable index | R2 stores objects; it runs no queries. A query representation beside the bundle would duplicate the search engine. Rejected. |
| **SQLite-backed Durable Object** | FTS5 with the bundle's tokenizer, `bm25` and `quick_check` work, and `ctx.storage.sql.exec` is synchronous, so the published opener contract fits. Refused there: `sqlite_version()`, `PRAGMA query_only`, temp tables, `BEGIN`/`SAVEPOINT`, and more than 100 bound parameters per statement. The published read path uses none of these except the last. **Chosen.** |
| Node host fallback | Not needed. It would have been the explicit alternative if no Worker path had worked. |

## The design

- **Snapshot.** CI (Cloudflare Workers Builds, at the exact commit) runs the published
  `buildKnowledgeBundle` from committed blobs. It reopens the bundle with the published
  `openKnowledgeBundle`, applies fail-closed safety gates, and exports the bundle's own DDL and rows
  with a manifest that binds repository, commit, policy bytes and digest, logical digest, sources
  and their blob ids, and the package pins. Builds are byte-reproducible; build time and CI identity
  are kept in a separate provenance file.
- **Immutable, atomic activation.** The snapshot is compiled into the Worker version. Deploying a
  version activates code and knowledge together. A rollback is a Worker rollback. The Worker has no
  publication path and no write binding for the index.
- **Serving.** One Durable Object per snapshot, named by its SHA-256, replays the snapshot into its
  SQLite in one transaction. The published `openKnowledgeBundle` then re-verifies it (logical digest
  over the imported rows, `quick_check`, FTS probe, repository, commit, policy), and the published
  `bundleSource` answers. The opener accepts only `SELECT`, `WITH` and `PRAGMA quick_check`. Above
  100 values it writes them into the statement as SQL literals: the same statement and values, so
  the same rows. The upstream fix, chunked IN lists in `@comforge/knowledge`, is proposed in the same
  change.
- **MCP.** One published `@comforge/mcp` server per request, stateless, toolset `knowledge`:
  `comforge_capabilities` and the three knowledge reads. The repository is fixed in code; there are
  no GitHub reads, writes or execution. A build-time shim works around one load-time `package.json`
  read in published `@comforge/cli` 0.18.1; the upstream fix, a version literal, is proposed in the
  same change.
- **Authorization.** `@cloudflare/workers-oauth-provider` is the authorization server (PKCE,
  RFC 9728 and RFC 8414 discovery, resource binding, refresh rotation, revocation). GitHub is the
  identity step only: the GitHub token is deleted after the user id is read. The grant scope is
  `engineering:read`, for an explicit GitHub user id allowlist, rechecked on every request and every
  refresh. Dynamic client registration accepts allowlisted redirect URIs only. Each principal gets
  its own limiter Durable Object (60 requests a minute, 4 in flight). Audit records carry metadata
  only.
- **Revocation outlives rollback.** Revoked snapshots and the minimum policy version live in a KV
  key outside every version. A missing or invalid key serves nothing.
- **Freshness.** The published vocabulary applies: `snapshot` when GitHub's `main` equals the
  indexed commit, `behind` when it moved, `unknown` when it cannot be read. The issue's word
  "current" is the bundle contract's `snapshot` with an equal `referenceHead`.

## Consequences

- The Free plan allows 10 ms of CPU per request. The cold path imports about a thousand rows and
  rebuilds two FTS5 indexes (about 200 ms wall time locally), so Workers Paid (from $5 a month) is
  likely required. That is an owner decision; nothing here buys it.
- The Worker script grows with the corpus (3.4 MB, 0.77 MB gzipped, with a 1.0 MB snapshot). Workers
  set no compressed limit and 64 MiB uncompressed. If the corpus outgrows a version, the snapshot
  moves to a separate immutable object store under the same manifest checks.
- `@modelcontextprotocol/sdk` 1.32.2, through `@comforge/mcp` 0.12.1, negotiates MCP protocol
  versions up to 2025-11-25. Clients on the stateless 2026-07-28 revision fall back to it. Moving up
  needs an `@comforge/mcp` release.
- The two upstream fixes need releases. Until they are pinned here, the shim and the parameter
  inlining stay, each guarded by a test that fails when its input changes.

Sources read 2026-12-07: developers.cloudflare.com `workers/platform/limits`,
`workers/platform/pricing`, `durable-objects/platform/limits`, `durable-objects/api/sql-storage`,
`workers/runtime-apis/nodejs/fs`, `workers/runtime-apis/webassembly`, `workers/ci-cd/builds`,
`agents/model-context-protocol/authorization`, `workers/versions-and-deployments/rollbacks`,
`kv/platform/limits`, `d1/platform/limits`; modelcontextprotocol.io `specification/2026-07-28`
(transports, authorization).
