# TypeScript examples

Task-oriented programs that use the published Comforge packages from your own TypeScript. Each
directory is a complete, minimal consumer project: `package.json` pinned to exact published
versions, a strict `tsconfig.json`, native `.ts` sources (no build step: Node.js ≥ 22.18 strips
types, Bun runs them directly) and the exact output it prints.

The documentation shows code from these files, never a copy: a page marks a snippet with
`<!-- snippet: examples/typescript/<name>/src/<file>.ts#<region> -->` and
`bun run docs:snippets` writes the region in. `bun run validate` fails when a page drifts.

| Example | Task | Packages |
|---|---|---|
| [secure-agent-workflow](secure-agent-workflow/) | Block a change that weakens an agent's guardrails | `@comforge/validation` |
| [architecture-validation](architecture-validation/) | Enforce layer boundaries in a TypeScript project | `@comforge/validation`, `ts-morph` |
| [engineering-knowledge](engineering-knowledge/) | Index committed decisions, search them and cite only committed evidence | `@comforge/knowledge` |
| [hybrid-retrieval](hybrid-retrieval/) | Add your embedding provider, stay within a budget, fall back to lexical search | `@comforge/knowledge` |
| [artifact-exchange](artifact-exchange/) | Attach a specification and a mockup to an issue and read them back verified | `@comforge/artifacts` |
| [durable-ledger](durable-ledger/) | Record an external side effect so a crash never repeats it (file and SQLite) | `@comforge/ledger` |
| [lifecycle-governance](lifecycle-governance/) | Decide lifecycle actions and verify an owner-signed grant, with separate owner and agent keys | `@comforge/core` |
| [mcp-host](mcp-host/) | Serve Comforge's MCP tools from your own HTTP server to an authenticated, read-only caller | `@comforge/mcp`, `@comforge/cli`, `@comforge/knowledge` |

## Run one

```sh
cd examples/typescript/secure-agent-workflow
npm install
npm run typecheck
npm start
```

## How they are tested

`bun run examples` copies each example to a clean temporary directory outside this repository,
installs it from the npm registry (the exact published versions, never the workspace), runs
`tsc --noEmit` and then `node src/main.ts` and `bun src/main.ts`, and compares stdout with
`expected-output.txt` byte for byte. `bun tooling/validate.ts examples` checks offline that every
import is a public export of a declared, released `@comforge/*` package, a `node:` built-in or a
file of the example.

Each example separates the code you reuse from its synthetic fixture (a temporary Git repository,
an in-memory stand-in for a remote service): the fixture is labelled and never needed in a real
project. No example reads a credential, pushes, merges or publishes.

## These are not the package consumers

`examples/<package>-consumer/` are each package's exhaustive conformance consumers, run against
the packed tarball before a release. These examples are the short, task-first path a developer
copies from.
