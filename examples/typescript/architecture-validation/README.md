# Architecture validation (TypeScript)

Enforce which directories may import which, from your own TypeScript, with the architecture
engine of `@comforge/validation`. The guide that explains it:
[enforce architecture](../../../docs/guides/enforce-architecture.md).

| | |
|---|---|
| Packages | `@comforge/validation` 0.7.0 (published), `ts-morph` 28.0.0 (its optional TypeScript analyzer) |
| Runtime | Node.js ≥ 22.18 (type stripping) or Bun ≥ 1.4; Git on `PATH` |
| Side effects | a temporary Git repository, removed at the end; no network, no credential |

```sh
npm install
npm run typecheck
npm start            # or: bun src/main.ts
```

`ts-morph` is an optional peer dependency of `@comforge/validation`: install it when your policy
configures the TypeScript analyzer. Without it the run is `incomplete` (exit 4), never a pass.

| File | Role |
|---|---|
| [`src/policy.ts`](src/policy.ts) | the rule as data: three domains and who may import whom |
| [`src/check.ts`](src/check.ts) | the integration code you reuse: `runArchitecture` over the working tree |
| [`src/main.ts`](src/main.ts) | the scenario: a clean baseline, the UI importing storage directly, the fix |
| [`src/fixture.ts`](src/fixture.ts) | a synthetic, disposable project; not needed in a real project |

Expected output: [`expected-output.txt`](expected-output.txt). CI runs this example against the
published package and compares its output byte for byte (`bun run examples`).
