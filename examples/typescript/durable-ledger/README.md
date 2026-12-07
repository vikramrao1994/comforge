# Durable ledger (TypeScript)

Make a side effect that must not happen twice (sending an invoice) safe to retry, with
`@comforge/ledger`: record the intent before acting, settle it with a compare-and-swap, and after
a crash reconcile with what the remote side saw instead of acting again. The recipe it backs:
[durable state in a file or in SQLite](../../../docs/recipes/08-file-and-sqlite-persistence.md).

| | |
|---|---|
| Packages | `@comforge/ledger` 0.1.0 (published) |
| Runtime | Node.js ≥ 22.18 (type stripping; `node:sqlite` prints an experimental warning on Node 22 and 24) or Bun ≥ 1.4; a local POSIX filesystem for the file adapter (not Windows) |
| Side effects | a temporary directory with a SQLite file and a file ledger, removed at the end; no network, no credential |

```sh
npm install
npm run typecheck
npm start            # or: bun src/main.ts
```

| File | Role |
|---|---|
| [`src/deliveries.ts`](src/deliveries.ts) | the integration code you reuse: the record type and `deliver`, a write-ahead send |
| [`src/stores.ts`](src/stores.ts) | opening the SQLite and the file adapter; the same contract for both |
| [`src/main.ts`](src/main.ts) | the scenario: a crash after the send, a restart that reconciles, two racing writers |
| [`src/fixture.ts`](src/fixture.ts) | a synthetic mail service that can crash its caller, and a temporary directory; not needed in a real project |

The ledger makes a retried side effect safe to reconcile; it does not make the side effect itself
atomic or lease it to one worker. `deliver` asks the remote whether an interrupted attempt landed,
so the remote must be able to answer that (a lookup or its own idempotency key).

Expected output: [`expected-output.txt`](expected-output.txt). CI runs this example against the
published package and compares its output byte for byte (`bun run examples`).
