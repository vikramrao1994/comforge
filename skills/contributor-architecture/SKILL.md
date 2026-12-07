---
name: contributor-architecture
description: Orient in the Comforge repository: packages, boundaries and where a change belongs.
category: contributor
---

# contributor-architecture

Orient in the Comforge repository: packages, boundaries and where a change belongs.

## When to use

- Any change to this repository, before the first edit.
- The task names a package, a protocol, the release tooling or a validator.

## Prerequisites

- `bun install`; read CLAUDE.md and context/routing.json.

## Examples

```sh
bun tooling/route.ts "add a retry to the ledger file adapter"   # files, skills, docs, validation
bun tooling/validate.ts boundaries architecture                 # text check, and the published architecture engine
```

## Decision rules

- Put a change in the lowest package that owns the concept: contracts in core, GitHub I/O in github, persistence in ledger, lifecycle in cli, tools in mcp.
- core stays pure: no I/O, no other package.
- Cross-package imports use package names, never relative paths.
- The allowed edges are data: `comforge.architecture.json`. A new edge is a change to that policy and to the package's dependencies, for the owner to review.
- Check whether a rule is blocking or advisory in docs/contributing/enforcement.md before relying on it.

## Security boundaries

- Never import from `harness/`, `tooling/` or `tests/` in package source.

## Validation

```sh
bun run validate && bun run test
```

## Failure and recovery

- `boundaries` or `architecture` failure: move the import to the owning package or expose it through its exports.
- `architecture` says the harness is not installed: `bun run harness:install`.

## References

- [docs/concepts/architecture.md](../../docs/concepts/architecture.md)
- [docs/contributing/enforcement.md](../../docs/contributing/enforcement.md)
- [context/routing.json](../../context/routing.json)
