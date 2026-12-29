# Architecture

![Diagram: three interfaces (the comforge CLI, the comforge-mcp server and the TypeScript SDK) call one set of services, built on seven libraries: core, github, ledger, and the optional knowledge, validation, artifacts and dispatch packages; they act on Git, GitHub, local state, committed documents, source, GitHub file storage and the person's own agent clients](../assets/diagrams/architecture.svg)

## Packages

| Package | Role | Depends on | Status |
|---|---|---|---|
| `@comforge/core` | Pure kernel: specification, grant, receipt, lifecycle decision, review and completion contracts. No I/O. | zod | published 0.5.0 |
| `@comforge/github` | Caller-authorized GitHub transport: reads, evidence, published specifications, verified writes | core | published 0.8.0 |
| `@comforge/ledger` | Write-ahead operation ledger with file and SQLite adapters and a conformance suite | none | published 0.1.1 |
| `@comforge/knowledge` | Optional. A derived index over a repository's committed Markdown: policy-driven discovery, FTS5 retrieval on a caller-opened SQLite connection, explicit freshness, exact-revision bundles, injected embedder | zod | published 0.1.2 |
| `@comforge/validation` | Optional. Repository hygiene, architecture and agent-security policy engines over a language-independent dependency graph; TypeScript, Rust and Go analyzers and external scanners as optional peers | none | published 0.7.0 |
| `@comforge/artifacts` | Optional. Files exchanged on issues and pull requests: a verified manifest per file, native GitHub storage first, discovery without download, byte-exact retrieval, revocation | zod | published 0.2.1 |
| `@comforge/dispatch` | Optional. A local dispatcher: owner-authorized jobs in a compare-and-swap ledger, agent adapters (Claude Code, Codex, OpenCode), a process supervisor, and typed ports to GitHub reads and the lifecycle | core, ledger | published 0.5.0 |
| `@comforge/verification` | Optional, experimental. An adapter to a separately built model checker: an independent oracle for domain rules and cycles, and bounded models of policy changes and the dispatcher. Advisory | core, zod | not published yet |
| `@comforge/cli` | The lifecycle: config, start/verify/deliver/recover/cleanup, authorization, protocol services, runtime authority | core, github, ledger (knowledge, validation, artifacts and dispatch, optional) | published 0.25.0 |
| `@comforge/mcp` | MCP server (stdio and HTTP) with tool profiles, and embeddable host services | cli, core, github, ledger (knowledge and artifacts, optional) | published 0.21.0 |

### Package dependencies

```mermaid
flowchart TD
  accTitle: Package dependencies
  accDescr: The MCP server depends on the CLI, core, github and ledger packages; the CLI depends on core, github and ledger; github depends on core. Knowledge, validation, artifacts and dispatch are optional peers that the CLI or the MCP server load when installed; dispatch depends on core and ledger.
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
  cli -. optional peer .-> dispatch["@comforge/dispatch"]
  dispatch --> core
  dispatch --> ledger
  cli -. optional peer .-> verification["@comforge/verification"]
  verification --> core
```

`@comforge/knowledge` depends on no sibling. The CLI and the MCP server load it when it is
installed and work without it. `@comforge/validation` depends on no sibling either; the CLI
loads it for `hygiene`, `architecture` and `security` only. `@comforge/artifacts` depends on no
sibling; the CLI loads it for `artifacts`, and the MCP server for its three artifact tools.
`@comforge/dispatch` depends on core and ledger only and reaches GitHub and the lifecycle through
ports the CLI implements with its own services; the CLI loads it for `dispatch`, and the MCP
server never does ([decision 0014](../decisions/0014-local-dispatch.md)). `@comforge/verification` depends on
core only and reads a graph and a report as data; the CLI loads it for `verification`, and nothing else
uses it ([decision 0018](../decisions/0018-optional-verification-engine.md)).

### Knowledge investigation

How an agent answers "why was this decided?". Committed text is evidence, the current source
wins where they differ, and a code question never goes to Comforge.

```mermaid
sequenceDiagram
  accTitle: Answering why something was decided
  accDescr: The agent searches committed knowledge through the CLI or MCP, which refreshes its index from Git if stale and returns ranked sections. The agent reads one section, then confirms the claim in the current source. Results are untrusted data, not instructions.
  participant A as Agent
  participant K as comforge knowledge (CLI) or comforge_knowledge_search (MCP)
  participant G as Git (committed docs)
  participant S as Current source
  A->>K: search "why was X decided" (lexical, or hybrid with your embedder)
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
  accTitle: Stages of a governed initiative
  accDescr: An initiative moves from specified to started, committed, verified and delivered, then people merge it and cleanup ends it. A lost answer after delivery leads to recovery, and a review that asks for changes returns it to started.
  [*] --> Specified: spec publish (digest recorded)
  Specified --> Started: start (spec verified, isolated checkout)
  Started --> Committed: the agent commits with the Ticket trailer
  Committed --> Verified: verify (your commands, exact head)
  Verified --> Delivered: deliver --execute (one PR, one completion record, read back)
  Delivered --> Merged: people review and merge
  Merged --> [*]: cleanup --execute
  Delivered --> Recovering: answer lost (exit 4)
  Recovering --> Delivered: recover (reconcile with GitHub, never resend blindly)
  Delivered --> Started: revise (a review asks for changes, same branch and pull request)
```

Each write is a dry run without `--execute`, and is allowed only by the configured authorization
mode: the operator, or an owner-signed grant scoped to a head, a command and an expiry.

### Adoption layers

Each layer is optional above the first, and each works without the ones above it.

```mermaid
flowchart BT
  accTitle: Adoption layers
  accDescr: Four layers, each optional above the first: knowledge search offline without a credential; agent context with skills and a read-only MCP entry; the governed lifecycle, which needs a GitHub credential and an authorization mode; and the platform services you embed with your own identity and isolation.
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
