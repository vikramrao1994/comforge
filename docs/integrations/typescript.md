# Use Comforge from your TypeScript app

Call Comforge's packages from your own program: search committed decisions, check a change
against your security policy, exchange verified files, or decide lifecycle actions. This page
takes one package from install to a passing run; the same steps apply to the others.

```sh
npm install --save-exact @comforge/knowledge
```

## Before you begin

- **Runtime:** Node.js 22.18 or later (it runs `.ts` files directly by stripping types) or Bun
  1.4 or later; Git on `PATH`. No build step is needed.
- **Interface:** this page is for the TypeScript SDK. If you only want your coding agent to use
  Comforge, [set up the agent](README.md) instead; it needs no code.
- **Pick the package for your task.** Each has a complete example project, pinned to the
  published version below and run in CI on Node.js and Bun from npm:

  | Task | Package (published) | Example project | Guide |
  |---|---|---|---|
  | search committed decisions and cite them | `@comforge/knowledge` 0.1.2 | [engineering-knowledge](../../examples/typescript/engineering-knowledge/) | [search](../guides/find-decisions.md) |
  | add your embedding provider (hybrid search) | `@comforge/knowledge` 0.1.2 | [hybrid-retrieval](../../examples/typescript/hybrid-retrieval/) | [hybrid](../guides/hybrid-retrieval.md) |
  | block a change that weakens agent security | `@comforge/validation` 0.6.0 | [secure-agent-workflow](../../examples/typescript/secure-agent-workflow/) | [security](../guides/secure-agent-changes.md) |
  | enforce layer boundaries | `@comforge/validation` 0.6.0 | [architecture-validation](../../examples/typescript/architecture-validation/) | [architecture](../guides/enforce-architecture.md) |
  | attach files to issues and read them back verified | `@comforge/artifacts` 0.2.1 | [artifact-exchange](../../examples/typescript/artifact-exchange/) | [artifacts](../guides/exchange-artifacts.md) |
  | record a side effect so a crash never repeats it | `@comforge/ledger` 0.1.1 | [durable-ledger](../../examples/typescript/durable-ledger/) | [recipe 8](../recipes/08-file-and-sqlite-persistence.md) |
  | decide lifecycle actions, verify owner-signed grants | `@comforge/core` 0.3.0 | [lifecycle-governance](../../examples/typescript/lifecycle-governance/) | [recipe 5](../recipes/05-owner-grants.md) |
  | serve the MCP tools from your own HTTP server | `@comforge/mcp` 0.12.4 | [mcp-host](../../examples/typescript/mcp-host/) | [recipe 17](../recipes/17-remote-http-mcp.md) |

- **Side effects of this page:** an index under `.comforge/knowledge/` in the repository you
  search (Git ignores it). No network call after install, no credential.

## 1. Install the package

Pin the exact version, so your lockfile decides what runs:

<!-- code-group: npm | bun -->
```sh [terminal]
npm install --save-exact @comforge/knowledge
npm install --save-dev typescript @types/node
```

```sh [terminal]
bun add --exact @comforge/knowledge
bun add --dev typescript @types/node
```
<!-- /code-group -->

The packages are ES modules: set `"type": "module"` in your `package.json`. To type-check `.ts`
files that Node.js runs directly, use `"module": "nodenext"`, `"allowImportingTsExtensions": true`
and `"erasableSyntaxOnly": true`, as in the example's
[`tsconfig.json`](../../examples/typescript/engineering-knowledge/tsconfig.json).

## 2. Open the service

Create one module that owns the service. `runtimeSqlite()` picks `node:sqlite` under Node.js and
`bun:sqlite` under Bun, so the same file runs on both:

<!-- snippet: examples/typescript/engineering-knowledge/src/knowledge.ts#open -->
```ts [src/knowledge.ts]
import {
  assertCommittedEvidence,
  createKnowledgeService,
  DEFAULT_POLICY,
  type KnowledgeService,
  NotCommittedEvidenceError,
  type SearchOutput,
} from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";

/** A lexical knowledge service over the worktree containing `dir`. No provider, no network. */
export async function openKnowledge(dir: string): Promise<KnowledgeService> {
  return createKnowledgeService({
    startDir: dir, // any directory inside the worktree
    sqlite: await runtimeSqlite(), // node:sqlite under Node, bun:sqlite under Bun
    policy: DEFAULT_POLICY, // docs/, README.md, AGENTS.md, CLAUDE.md
  });
}
```

## 3. Call it

Add the helpers that turn a result into citations and refuse uncommitted text, in the same file:

<!-- snippet: examples/typescript/engineering-knowledge/src/knowledge.ts#cite -->
```ts [src/knowledge.ts]
export interface Citation {
  path: string;
  heading: string;
  lines: string;
  snippet: string;
}

/** The best section of each hit, as something a person can open: path, heading and lines. */
export function citations(out: SearchOutput): Citation[] {
  return out.results.flatMap((hit) => {
    const section = hit.sections[0];
    if (!section) return [];
    const { start, end } = section.lines;
    return [
      {
        path: hit.document.path,
        heading: section.headingPath,
        lines: `L${start}-${end}`,
        snippet: section.snippet,
      },
    ];
  });
}

/** `{ path, commit }` when the top hit may be cited as evidence, else the refusal reason. */
export function evidence(out: SearchOutput): { path: string; commit: string } | string {
  const top = out.results[0];
  if (!top) return "no result";
  try {
    return assertCommittedEvidence(top.document, out.freshness);
  } catch (e) {
    // `working-tree-content` or `index-not-current`: found, but not evidence.
    if (e instanceof NotCommittedEvidenceError) return e.reason;
    throw e;
  }
}
```

Then use them from your program. In your code `knowledge` is
`await openKnowledge(process.cwd())`; the example opens a disposable repository instead
([`src/main.ts`](../../examples/typescript/engineering-knowledge/src/main.ts)):

<!-- snippet: examples/typescript/engineering-knowledge/src/main.ts#search -->
```ts [src/main.ts]
const built = knowledge.rebuild();
const { documents } = knowledge.status().index;
console.log(`indexed ${documents} documents (${built.freshness.status})`);

const found = knowledge.search({ query: "retry budget backoff jitter" });
for (const c of citations(found)) console.log(`  ${c.path} › ${c.heading} ${c.lines}`);
const cited = evidence(found);
console.log(`citable: ${typeof cited === "string" ? `no (${cited})` : cited.path}`);
```

Close the service when your program is done with it: `knowledge.close()`.

## Verify it runs

Type-check, then run the same file on each runtime:

```sh
npx tsc --noEmit -p tsconfig.json
node src/main.ts        # or: bun src/main.ts
```

The example prints:

```text [output]
indexed 3 documents (refreshed)
  docs/decisions/0001-retry-budget.md › 0001 Retry budget for supplier feeds › Decision L7-10
  docs/reports/ACME-101-supplier-feed-report.md › ACME-101 Supplier feed incident report › Findings L3-6
citable: docs/decisions/0001-retry-budget.md
```

Each line under the first is a citation a person can open: file, section and lines. `citable`
names the top result because it is committed at the indexed `HEAD`. To try it without writing
code, copy the example and run it:

```sh
cp -R examples/typescript/engineering-knowledge my-first-search && cd my-first-search
npm install && npm run typecheck && npm start
```

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `ERR_UNKNOWN_FILE_EXTENSION` (Unknown file extension ".ts") | Node.js older than 22.18 does not strip types by default | upgrade Node.js, or run with Bun |
| `TS5097: An import path can only end with a '.ts' extension when 'allowImportingTsExtensions' is enabled` | the `tsconfig.json` does not allow `.ts` imports | copy the example's `tsconfig.json` options |
| "… is not inside a Git repository" | `startDir` is outside a Git worktree | pass a directory inside the repository you want to search |
| `fts5-unavailable` | the runtime's SQLite has no full-text search | use Node.js 22.18+ or Bun 1.4+ |

Every error code: [errors](../reference/errors.md).

## Next steps

- The guide for your task, from the table in [Before you begin](#before-you-begin).
- Every export, with its types: [TypeScript API](../reference/api.md) and
  [the API inventory](../reference/inventory/api.md).
- When a CLI or MCP server fits better than code: [choosing an interface](../reference/tool-selection.md).
- Test-first initiatives: `services.tdd({ action, id, … })` runs the same cycle as `comforge tdd`
  (cli 0.19.0 candidate; [guide](../guides/run-test-first.md)).
