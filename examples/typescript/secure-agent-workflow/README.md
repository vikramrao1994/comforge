# Secure agent workflow (TypeScript)

Block a change that weakens an agent's guardrails, from your own TypeScript, with the security
engine of `@comforge/validation`. The guide that explains it:
[secure agent changes](../../../docs/guides/secure-agent-changes.md).

| | |
|---|---|
| Packages | `@comforge/validation` 0.5.0 (published) |
| Runtime | Node.js ≥ 22.18 (type stripping) or Bun ≥ 1.4; Git on `PATH` |
| Side effects | a temporary Git repository, removed at the end; no network, no credential |

```sh
npm install
npm run typecheck
npm start            # or: bun src/main.ts
```

| File | Role |
|---|---|
| [`src/check.ts`](src/check.ts) | the integration code you reuse: `runSecurity` against a trusted base |
| [`src/main.ts`](src/main.ts) | the scenario: policy on `main`, an agent branch that widens its permissions, the fix |
| [`src/fixture.ts`](src/fixture.ts) | a synthetic, disposable repository; not needed in a real project |

Expected output: [`expected-output.txt`](expected-output.txt). CI runs this example against the
published package and compares its output byte for byte (`bun run examples`).
