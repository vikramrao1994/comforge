# Enforce architecture

An agent under time pressure takes the shortest import. A rule in a prompt is a suggestion; a
rule that fails the check is not. `@comforge/validation` turns your layering, ownership and
hygiene rules into data that a command checks.

![Terminal recording: the policy passes, an edit makes the UI import storage directly and the check fails with the rule's fix, then the edit goes through the API layer and passes](../assets/demos/architecture-check.svg)

## Write the rule once

```json
{
  "schema": "comforge-architecture-policy/v1",
  "analyzers": { "typescript": { "extensions": [".ts"], "tsconfig": "tsconfig.json" } },
  "domains": [
    { "id": "ui", "root": "src/ui", "description": "Rendering only.", "mayImport": ["api"] },
    { "id": "api", "root": "src/api", "description": "The only caller of storage.", "mayImport": ["storage"] },
    { "id": "storage", "root": "src/storage", "description": "Owns the database." }
  ],
  "rules": [
    { "id": "layers", "type": "domain-dependencies", "severity": "error", "remediation": "Call storage through src/api." }
  ]
}
```

Save it as `comforge.architecture.json`, then install the engine and the analyzer you need:

```sh
npm install --save-dev --save-exact @comforge/validation ts-morph
npx comforge architecture validate    # the whole repository
npx comforge architecture check       # only the staged change: put it in a pre-commit hook
```

A failure names the file, the line, the import and your remediation text. Other rule types cover
cycles, which module may own a resource (`bun:sqlite`, say) or a path literal, and unmapped
directories. `comforge hygiene` checks the repository itself: protected paths, references that
must resolve, archived files nothing may import, exact version pins.

## In TypeScript

The same rule from your own code: [`examples/typescript/architecture-validation`](../../examples/typescript/architecture-validation/) (`@comforge/validation` 0.4.0 with its optional peer `ts-morph` 28.0.0; Node.js ≥ 22.18 or Bun ≥ 1.4; CI installs it from npm and runs it on both).

<!-- snippet: examples/typescript/architecture-validation/src/policy.ts#policy -->
```ts [src/policy.ts]
/** ui may import api, api may import storage; nothing else crosses a boundary. */
export const policy = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { typescript: { extensions: [".ts"], tsconfig: "tsconfig.json" } },
  domains: [
    { id: "ui", root: "src/ui", description: "Rendering only.", mayImport: ["api"] },
    {
      id: "api",
      root: "src/api",
      description: "The only caller of storage.",
      mayImport: ["storage"],
    },
    { id: "storage", root: "src/storage", description: "Owns the database." },
  ],
  rules: [
    {
      id: "layers",
      type: "domain-dependencies",
      severity: "error",
      remediation: "Call storage through src/api.",
    },
  ],
};
```

<!-- snippet: examples/typescript/architecture-validation/src/check.ts#check -->
```ts [src/check.ts]
import {
  exitStatus,
  openRepository,
  parseArchitecturePolicy,
  type Report,
  runArchitecture,
} from "@comforge/validation";

/** Validate the whole working tree at `root` against `policyText` (comforge.architecture.json). */
export async function checkArchitecture(root: string, policyText: string): Promise<Report> {
  const loaded = parseArchitecturePolicy(policyText, "comforge.architecture.json");
  return runArchitecture({ repo: openRepository(root), loaded, mode: "validate" });
}

/** One line per error: `<rule id> <path>:<line> <remediation>`. */
export function errors(report: Report): string[] {
  return report.findings
    .filter((f) => f.severity === "error")
    .map((f) => `${f.rule} ${f.path}:${f.line} ${f.remediation ?? f.message}`);
}

export { exitStatus }; // 0 pass, 1 fail, 4 incomplete (an analyzer could not load or parse)
```

<!-- snippet: examples/typescript/architecture-validation/src/main.ts#violation -->
```ts [src/main.ts]
// The agent's shortcut: the UI imports storage, skipping the api layer.
project.write(
  "src/ui/view.ts",
  'import { rows } from "../storage/db.ts";\n\nexport const render = () => rows().join(", ");\n',
);
const report = await checkArchitecture(project.root, policyText);
console.log(`after the shortcut: ${report.outcome} (exit ${exitStatus(report)})`);
for (const line of errors(report)) console.log(`  ${line}`);
```

## What "enforced" means here

- The check runs where you put it: a hook, CI, or both. Comforge doesn't install it for you.
- **Missing facts never pass.** An analyzer that can't load, a parse failure or (if your policy
  says so) an unresolved import makes the run `incomplete`, exit 4.
- The engines read; they never delete, move or fix a file.
- Analysis is built in for TypeScript/JavaScript and, bounded, for Rust. For another language,
  hand in a dependency graph you produce; it stays diagnostic unless your policy trusts its
  producer. There is no universal language analysis.

[Recorded demo](../demos/architecture-check.md) ·
[concept](../concepts/repository-policy.md) ·
[package reference](../../packages/validation/README.md) ·
[a TypeScript and Rust example](../../examples/validation-consumer)
