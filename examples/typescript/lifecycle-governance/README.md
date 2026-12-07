# Lifecycle governance (TypeScript)

Decide whether a lifecycle step may proceed, and verify an owner-signed grant before an agent
acts, from your own TypeScript, with `@comforge/core`. The concepts:
[protocols and authority](../../../docs/concepts/protocols-and-authority.md); the CLI path:
[recipe 05, owner grants](../../../docs/recipes/05-owner-grants.md).

| | |
|---|---|
| Packages | `@comforge/core` 0.3.0 (published) |
| Runtime | Node.js ≥ 22.18 (type stripping) or Bun ≥ 1.4 |
| Side effects | none: pure functions, no file, no network; keys exist in memory for one run |

```sh
npm install
npm run typecheck
npm start            # or: bun src/main.ts
```

| File | Role |
|---|---|
| [`src/governance.ts`](src/governance.ts) | the integration code you reuse: your trusted protocol configuration and `authorize` |
| [`src/main.ts`](src/main.ts) | the scenario: four lifecycle decisions, then one grant checked five ways |
| [`src/owner.ts`](src/owner.ts) | the owner's signing side; in a real deployment it runs on the owner's machine, never beside the agent |

An `allow` from `evaluateLifecycleAction` answers one question about observed evidence; it never
authorizes anything. A grant authorizes only the action its mode names, only against live state
you verified, and only when signed by a key in your own trusted list.

Expected output: [`expected-output.txt`](expected-output.txt). CI runs this example against the
published package and compares its output byte for byte (`bun run examples`).
