# Artifact exchange (TypeScript)

Publish a specification and a mockup as integrity-bound artifacts on an issue, list and read them
back verified, and see bytes altered after publication refused, from your own TypeScript, with
`@comforge/artifacts`. The guide that explains it:
[exchange artifacts](../../../docs/guides/exchange-artifacts.md).

| | |
|---|---|
| Packages | `@comforge/artifacts` 0.2.0 (published) |
| Runtime | Node.js ≥ 22.18 (type stripping) or Bun ≥ 1.4 |
| Side effects | a temporary local store, removed at the end; no network, no credential |

```sh
npm install
npm run typecheck
npm start            # or: bun src/main.ts
```

| File | Role |
|---|---|
| [`src/exchange.ts`](src/exchange.ts) | the integration code you reuse: `githubExchange` wires the real GitHub API (the platform `fetch`, `GITHUB_TOKEN`); `exchangeFor` takes any thread and storage. The example never calls `githubExchange` |
| [`src/main.ts`](src/main.ts) | the scenario: plan, publish, list, read, tamper, verify |
| [`src/fixture.ts`](src/fixture.ts) | a synthetic in-memory issue thread and a temporary store directory; not needed in a real project |

The stand-in replaces the issue thread (`ThreadReader` and `Commenter`), and the bytes go to
`createLocalProvider` instead of GitHub storage. Against GitHub, Markdown is stored as an issue
artifact and other files as release assets; the manifest, trust and verification are the same.

Expected output: [`expected-output.txt`](expected-output.txt). CI runs this example against the
published package and compares its output byte for byte (`bun run examples`).
