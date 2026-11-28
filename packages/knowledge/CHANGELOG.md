# Changelog

## 0.1.0

- First release: a derived, rebuildable index over a repository's committed Markdown. Policy-driven discovery from git, deterministic parsing and secret redaction before storage, SQLite FTS5 retrieval on a caller-opened connection (`node:sqlite`, `bun:sqlite`), explicit freshness states with a fail-closed default for a stale index, and a `committed` flag with `assertCommittedEvidence` separating working-tree text from committed evidence.
- Exact-revision bundles bound to repository, commit, policy digest, schema and a logical content digest, refused on any mismatch; optional hybrid retrieval through an injected embedder, with the lexical ranking whenever vectors or the embedder are unavailable. No provider, no network call, one dependency (`zod`).
