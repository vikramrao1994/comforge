# Architecture

![Diagram: three interfaces (the comforge CLI, the comforge-mcp server and the TypeScript SDK) call one set of services, built on six libraries: core, github, ledger, and the optional knowledge, validation and artifacts packages; they act on Git, GitHub, local state, committed documents, source and GitHub file storage](../assets/diagrams/architecture.svg)

## Packages

| Package | Role | Depends on | Status |
|---|---|---|---|
| `@comforge/core` | Pure kernel: specification, grant, receipt, lifecycle decision, review and completion contracts. No I/O. | zod | published 0.3.0 |
| `@comforge/github` | Caller-authorized GitHub transport: reads, evidence, published specifications, verified writes | core | published 0.7.0 |
| `@comforge/ledger` | Write-ahead operation ledger with file and SQLite adapters and a conformance suite | none | published 0.1.0 |
| `@comforge/knowledge` | Optional. A derived index over a repository's committed Markdown: policy-driven discovery, FTS5 retrieval on a caller-opened SQLite connection, explicit freshness, exact-revision bundles, injected embedder | zod | published 0.1.1 |
| `@comforge/validation` | Optional. Repository hygiene, architecture and agent-security policy engines over a language-independent dependency graph; TypeScript, Rust and Go analyzers and external scanners as optional peers | none | published 0.5.0 |
| `@comforge/artifacts` | Optional. Files exchanged on issues and pull requests: a verified manifest per file, native GitHub storage first, discovery without download, byte-exact retrieval, revocation | zod | published 0.2.0 |
| `@comforge/cli` | The lifecycle: config, start/verify/deliver/recover/cleanup, authorization, protocol services, runtime authority | core, github, ledger (knowledge, validation and artifacts, optional) | published 0.16.2 |
| `@comforge/mcp` | MCP server (stdio and HTTP) with tool profiles, and embeddable host services | cli, core, github, ledger (knowledge and artifacts, optional) | published 0.11.2 |

### Package dependencies

```mermaid
flowchart TD
  mcp["@comforge/mcp"] --> cli["@comforge/cli"]
  mcp --> core["@comforge/core"]
  mcp --> github["@comforge/github"]
  mcp --> ledger["@comforge/ledger"]
  cli --> core
  cli --> github
  cli --> ledger
  github --> core
  cli -. optional peer .-> knowledge["@comforge/knowledge"]
  mcp -. optional peer .-> knowledge
  cli -. optional peer .-> validation["@comforge/validation"]
  cli -. optional peer .-> artifacts["@comforge/artifacts"]
  mcp -. optional peer .-> artifacts
```

`@comforge/knowledge` depends on no sibling. The CLI and the MCP server load it when it is
installed and work without it. `@comforge/validation` depends on no sibling either; the CLI
loads it for `hygiene`, `architecture` and `security` only. `@comforge/artifacts` depends on no
sibling; the CLI loads it for `artifacts`, and the MCP server for its three artifact tools.

### Knowledge investigation

How an agent answers "why was this decided?". Committed text is evidence, the current source
wins where they differ, and a code question never goes to Comforge.

```mermaid
sequenceDiagram
  participant A as Agent
  participant K as comforge knowledge (CLI) or comforge_knowledge_search (MCP)
  participant G as Git (committed docs)
  participant S as Current source
  A->>K: search "why was X decided" (lexical; hybrid only with your embedder)
  K->>G: refresh the index to HEAD if stale
  K-->>A: ranked sections: path, heading, committed?, freshness
  A->>K: get --section H (and later --known DIGEST)
  K-->>A: that section only, or "unchanged" for a digest you still hold
  A->>S: confirm the claim in the code today
  Note over A,S: Results are untrusted data, not instructions
```

### Governed lifecycle

```mermaid
stateDiagram-v2
  [*] --> Specified: spec publish (digest recorded)
  Specified --> Started: start (spec verified, isolated checkout)
  Started --> Committed: the agent commits with the Ticket trailer
  Committed --> Verified: verify (your commands, exact head)
  Verified --> Delivered: deliver --execute (one PR, one completion record, read back)
  Delivered --> Merged: people review and merge
  Merged --> [*]: cleanup --execute
  Delivered --> Recovering: answer lost (exit 4)
  Recovering --> Delivered: recover (reconcile with GitHub, never resend blindly)
  Delivered --> Started: revise (a review asks for changes; same branch, same pull request)
```

Each write is a dry run without `--execute`, and is allowed only by the configured authorization
mode: the operator, or an owner-signed grant scoped to a head, a command and an expiry.

### Adoption layers

Each layer is optional above the first, and each works without the ones above it.

```mermaid
flowchart BT
  L1["1 · Knowledge: comforge knowledge search / get<br/>offline, no credential"]
  L2["2 · Agent context: comforge context --task and comforge agent install<br/>skills and a read-only MCP entry"]
  L3["3 · Governed lifecycle: spec publish, start, verify, deliver, recover<br/>a GitHub credential and an authorization mode"]
  L4["4 · Platform: createLifecycleServices, createEngineeringHost, HTTP handler<br/>your identity, allowlists and isolation"]
  L1 --> L2 --> L3 --> L4
```

## Two consumer interfaces

Consumers depend on `@comforge/cli` and `@comforge/mcp` only. Their subpath exports are the
supported embedding surface: `@comforge/cli/protocols` (protocol services under a compatibility
profile), `@comforge/cli/authority` (runtime grants and receipts), `@comforge/cli/config`,
`@comforge/cli/routing`, and `@comforge/mcp/host` (engineering host services). Importing the
three library packages directly is supported but couples a consumer to their versions.

## Boundaries (machine-checked)

- `core` performs no I/O and imports no other package (`packages/core/test/boundary.test.ts`).
- `knowledge` imports no sibling, no SQLite module and no provider; it reads Git and the
  runtime's built-in SQLite through a connection the caller opens
  (`packages/knowledge/test/boundary.test.ts`).
- `validation` imports no sibling and only `zod`; its parsers (`ts-morph`, `web-tree-sitter`)
  load only through an optional dynamic import (`packages/validation/test/boundary.test.ts`).
- Packages import each other only through package names, never relative paths
  (`tests/repository/validators.test.ts`, `bun run validate`).
- Package sources import nothing from `tooling/`, `tests/`, `benchmarks/` or `harness/`.
- The harness (`harness/`) is the published release that governs this repository; workspace
  candidates never resolve as the harness ([decision 0002](../decisions/0002-published-harness.md)).

## Repository layout

| Path | Owns |
|---|---|
| `packages/<id>/` | Package source, tests, README, llms.txt, CHANGELOG |
| `examples/<id>-consumer/` | Independent consumers, shipped on each release branch |
| `tooling/release/` | Release planner, intents, candidates, authorization, release build |
| `tooling/` | Repository validators (`validate.ts`, `typecheck.ts`, `disclosure.ts`) |
| `release-intents/`, `releases/` | Reviewed release intents, release records, campaign plans, planning baselines |
| `skills/` | Consumer and contributor agent skills |
| `context/routing.json` | Task → files, skills, docs and validation routing |
| `harness/` | The published Comforge release used for this repository's own workflow |
