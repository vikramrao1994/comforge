# Runtime spikes (Phase 1 evidence)

Reproducible probes behind [decision 0009](../../../docs/decisions/0009-remote-knowledge-on-workers.md).
They are evidence, not part of the Worker; nothing here is built into `dist/`.

| Probe | Run | Result recorded 2026-12-07 |
|---|---|---|
| `worker.ts` + `sqliteWasm.ts`: the official SQLite WebAssembly build in workerd | build a bundle into `../.bundle/` (`bun run harness -- knowledge bundle --revision HEAD --out apps/knowledge-mcp/.bundle/comforge.sqlite` from the repository root), then `wrangler dev -c spike/wrangler.jsonc` | `CompileError: WebAssembly.Module(): Wasm code generation disallowed by embedder` during module initialisation (it installs callbacks by generating Wasm). `node:fs` with a writable `/tmp` works. Rejected. |
| `parity-inproc.ts`: the same WebAssembly opener under Bun and Node | `bun spike/parity-inproc.ts <bundle> ../../comforge.knowledge.json evaluation/queries.json` | healthy open; 22 frozen cases, 0 differences from `bun:sqlite` and `node:sqlite`. The engine is correct; the platform refuses it. |
| `do-worker.ts`: Durable Object SQLite capabilities | `wrangler dev -c spike/wrangler-do.jsonc` | FTS5 with `porter unicode61 remove_diacritics 2 tokenchars '_'`, `bm25`, `PRAGMA quick_check`: yes. `sqlite_version()`, `PRAGMA query_only`, temp tables, `BEGIN`/`SAVEPOINT`, `VACUUM`: not authorized. Chosen. |
| `sql.js` 1.17.0 | (removed after the probe) | `no such module: fts5`. Rejected. |
