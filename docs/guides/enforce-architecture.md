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
