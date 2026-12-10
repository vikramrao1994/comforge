# Recipe 11 — route a task to the right context

<!-- recipe: {"world": "repository"} -->

> **Guide:** [the knowledge map](../contributing/knowledge.md) (contributors to this repository only). This page is the script CI runs for that task: run it to reproduce the result; the guide has the steps and the code to copy.

An agent asks which files, skill, documents and validation a task needs, instead of loading the
whole repository. Routing is guidance only: no command reads it to decide a permission.
`@comforge/cli` 0.19.0 (published) over this repository's own manifest
([`context/routing.json`](../../context/routing.json)).

**How this page is tested.** CI runs the blocks in a checkout of this repository.

```sh recipe
comforge context --task "change how the ledger stores operations" --json
```
<!-- recipe-expect: {"json": {"match.id": "ledger"}} -->

```sh recipe
comforge context check --json
```
<!-- recipe-expect: {"exit": 0} -->

`context check` validates the manifest: unique triggers, existing files and skills. The same
routing runs through MCP as `comforge_context`, and in this repository as
`bun tooling/route.ts "<task>"`.

## Errors

| Code | Cause |
|---|---|
| `config-invalid` | the configuration has no `context.manifest`, or the manifest is missing, unreadable or fails its schema |

## Side effects, security, cleanup

- **Writes:** none; both commands only read. No cleanup.
- **Security:** routing output is guidance. It never grants a permission, and an agent must not
  treat it as one.
