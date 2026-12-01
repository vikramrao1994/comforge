<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/comforge-logo-dark.svg">
    <img alt="Comforge" src="docs/assets/brand/comforge-logo-light.svg" height="56">
  </picture>
</p>

<h3 align="center">The engineering control plane for AI coding agents.</h3>

<p align="center">
  Engineering memory, intent-aware context, governed execution and verifiable delivery for the
  coding agent you already use. Comforge does not replace the agent: it gives it your repository's
  decisions and history, keeps its GitHub writes inside rules you set, and leaves every approval
  with people.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@comforge/cli"><img alt="npm @comforge/cli" src="https://img.shields.io/npm/v/@comforge/cli?label=%40comforge%2Fcli&color=0b7285"></a>
  <a href="https://www.npmjs.com/package/@comforge/mcp"><img alt="npm @comforge/mcp" src="https://img.shields.io/npm/v/@comforge/mcp?label=%40comforge%2Fmcp&color=0b7285"></a>
  <a href="https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@comforge/cli?color=0b7285"></a>
</p>

<p align="center">
  <a href="docs/getting-started/quickstart-cli.md">Quickstart</a> ·
  <a href="docs/recipes/README.md">Recipes</a> ·
  <a href="docs/benchmarks/README.md">Benchmarks</a> ·
  <a href="docs/integrations/claude-code.md">Claude Code</a> ·
  <a href="docs/README.md">Documentation</a>
</p>

## Measured on a real repository

In an exploratory blind-scored campaign (18 Claude Code sessions on one real repository: six
tasks, three configurations, one repetition each), the **guided** configuration (Comforge MCP
plus its skills and a short guidance file) compared with the client on its own as follows.
**Retrieval was lexical only, with zero embedding calls.** These numbers say nothing about hybrid
retrieval.

| Against vanilla Claude Code, summed over six tasks | Guided |
|---|---|
| Input-equivalent tokens (input + cache creation + cache read) | **35.5% fewer input-equivalent tokens** |
| Hypothetical cost at list rates, cache effects removed | **34.4% lower hypothetical cache-neutral cost** |
| Wall-clock time | **27.6% less elapsed time** |
| Mean score of two blind assessors | **blind quality 4.25 vs 3.83 / 5** (passive MCP only: 4.00) |

**Engineering memory.** The assessors noted superseded claims repeated as current: 8 in the
vanilla answers, 3 in passive, 1 in guided, across the six tasks. That is an observation on six
tasks, not an error rate. **Citation accuracy was not better:** 91/93, 94/96 and 93/96 of the
checked `path:line` citations were correct (278/285 overall).

The gains came mostly from the history and handover tasks. Plain Claude Code scored highest on
the security task. On the code-navigation control task Comforge was rightly unused. These are
one repository, one model and one repetition per cell: no significance, no general saving, and
the private source cannot be reproduced by others. Read the
[method, every per-task number, the counterexamples and the stopped attempts](docs/benchmarks/guided-integration-001.md)
before you quote it.

## Why Comforge

A coding agent starts each session knowing nothing your repository has decided. It rediscovers
history by reading files, repeats approaches that were already rejected, and writes to GitHub
with whatever rules its prompt remembers. Comforge adds the missing layer around the agent:

| | |
|---|---|
| **Remember** | Committed decisions, reports and architecture notes are indexed with their revision, commit state and freshness, so an agent searches and cites prior work, section by section, before it starts. Lexical retrieval works offline with nothing else to run. Optional **hybrid** retrieval fuses in semantic ranking from an embedder you supply, and falls back to the exact lexical answer whenever it cannot run ([below](#engineering-memory-lexical-and-hybrid)). |
| **Coordinate** | Each ticket gets its own checkout and branch. State lives in the repository, not in a session, so another agent or person resumes from the same record. Deterministic routing tells a session which kind of task it has and where to start, and sends code questions back to the agent's own tools. |
| **Govern** | Work starts from a published specification whose digest is checked. Every GitHub write is a dry run until `--execute`, and is allowed by the operator or an owner-signed grant scoped to a head, a command and an expiry. Comforge never merges, approves, deploys or closes an issue. |
| **Verify** | Your validation commands run on the exact committed head. Completion records are checked against the specification and read back. Reports carry generated facts and an evidence manifest. Installed packages are verified against a lock record and their provenance. |

**Context efficiency runs through all four.** Tool sets list only one task kind's tools. Reads
are summary-first and section-level. A `known` digest turns an unchanged re-read into a short
marker. A CLI `--agent` mode prints compact JSON.

### Engineering memory: lexical and hybrid

```mermaid
flowchart LR
  q["Query<br/>+ filters: ticket, document type,<br/>domain, path prefix, archive"] --> exact["Exact tiers<br/>own ticket id · filename ticket · exact path"]
  q --> lex["Lexical<br/>SQLite FTS5 · BM25 over sections"]
  q -. "optional: your embedder" .-> sem["Semantic<br/>query vector · best section-chunk cosine"]
  lex --> rrf["Reciprocal-rank fusion<br/>k = 10, top 100 from each list"]
  sem -.-> rrf
  exact --> out["Ranked documents and sections<br/>path · heading · committed? · freshness · revision"]
  rrf --> out
  sem -. "no embedder, no vectors, error,<br/>timeout, rate cap, kill switch" .-> fb["Exact lexical answer"]
  fb --> out
```

- **Lexical** finds ticket IDs, paths, error codes and exact technical terms. It needs no provider,
  no network and no vector database, and it is what the stock CLI and `comforge-mcp` serve.
- **Hybrid** also finds paraphrases and conceptual matches. Exact ticket and path matches still
  rank first.

  It is optional, and it needs:
  - an `Embedder` adapter for the provider **you** choose;
  - its credential;
  - your acceptance that section text and queries go to that provider.

  Vectors live in a local SQLite file beside the index, at 1536 dimensions in int8; 0.1.0 has no
  external vector-database adapter. You enable hybrid in your own program or MCP host:
  `createKnowledgeService` with an `embedder`, and `serviceSource(..., { hybrid: true })`.
- **Both** rank documents and their sections. Neither is a source-code or symbol index.
- **Every answer** carries its revision, whether the text is committed, and the index's
  freshness.
- **Selective, cheap reads.** Search returns sections, `get` returns one section or an outline,
  and a `known` digest turns an unchanged re-read into a marker.

Tested walk-through, with a provider adapter, the fallback conditions and when to choose which:
[recipe 12](docs/recipes/12-knowledge-retrieval.md).

**Who it is for.**
- **Individual developers** using Claude Code, Codex or Cursor who want an agent to find and cite
  their repository's decisions.
- **AI-native repositories** where several agents work in parallel and every pull request must be
  traceable to a specification and a validated commit.
- **Custom engineering platforms** that embed the lifecycle services or the MCP host in their own
  server, with their own identity and per-repository authorization.

**What it is not.**
- **Not an autonomous coding agent.** It has no model.
- **Not a universal code index.** For "where is this code and what does it do", the agent's own
  search, reads and code graph are faster and always current; Comforge says so in its routing.
- **Not a sandbox.** Validation runs your code as you, and isolation is the host's job.
- **Not exactly-once.** Recovery reconciles a lost write with what GitHub shows.
- **Limited platforms.** GitHub only; macOS and Linux only.

## Quickstart

Node.js ≥ 22.18 or Bun ≥ 1.4, Git ≥ 2.30, macOS or Linux. Pick a path. Both were run in fresh
repositories with the released packages ([full quickstart and measurements](docs/getting-started/quickstart-cli.md)).

**Path 1 · engineering intelligence: read-only, no GitHub credential for Comforge.**

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/knowledge
npx comforge knowledge search "why do we cache widgets"    # no configuration or remote needed
npx comforge init --write                                  # comforge.config.json, detected (32 lines)
npx comforge context --task "why was the cache decided" --agent
npx comforge agent install --client claude-code --write    # four task-shaped skills
```

For a read-only MCP server, add `@comforge/mcp`, push `comforge.config.json` to your base branch
(the server trusts the configuration only there), and run
`npx comforge agent install --client claude-code --mcp --toolset knowledge --offline --write`.

**Path 2 · governed lifecycle: specification, isolated checkout, validated delivery.**

```sh
npm install --save-dev --save-exact @comforge/cli
npx comforge init --write      # then set security.authorization; commit and push to the base branch
npx comforge doctor            # runtime, Git, configuration, credential
```

GitHub writes need a credential and an authorization mode: the operator, or owner-signed grants.
Every write is a dry run until `--execute`. Run the installed executables; never `npx
@comforge/cli@…` in a trusted workflow.

## Four ways to integrate

| Surface | For | Start here |
|---|---|---|
| **CLI** (`comforge`) | people, scripts, CI, and agents that run shell commands | [quickstart](docs/getting-started/quickstart-cli.md) |
| **MCP over stdio** (`comforge-mcp`) | a coding agent on the same machine: Claude Code, Codex, Cursor | [MCP quickstart](docs/getting-started/quickstart-mcp.md) · [recipe 15](docs/recipes/15-agent-setup-and-compact-reads.md) |
| **Remote MCP over Streamable HTTP** (`createHttpHandler`) | hosted and cloud agent clients, behind **your** authentication | [recipe 17](docs/recipes/17-remote-http-mcp.md) · [deploying the handler](docs/reference/mcp.md#deploying-the-http-handler) |
| **TypeScript SDK** (`createLifecycleServices`, `createEngineeringHost`, `registerComforgeTools`) | your own server or platform, with your own adapters and storage | [recipe 7](docs/recipes/07-embedded-host-services.md) · [host services](docs/concepts/host-services.md) |

```mermaid
flowchart LR
  dev(["Developer or CI"]) --> cli["CLI<br/>comforge"]
  local(["Local coding agent"]) --> stdio["MCP stdio<br/>comforge-mcp"]
  remote(["Remote agent client"]) -->|"Streamable HTTP<br/>+ your auth"| http["createHttpHandler<br/>in your server"]
  app(["Your platform"]) --> sdk["TypeScript SDK"]
  cli & stdio & http & sdk --> services["Shared engineering services<br/>knowledge · routing · lifecycle · evidence · authorization"]
  services --> r1[("repository A<br/>checkout")]
  services --> r2[("repository B<br/>checkout")]
  services -->|"evidence reads,<br/>no checkout"| gh[("GitHub")]
```

**Remote MCP over Streamable HTTP.** One handler serves several repositories, each principal
with its own repository allowlist and profiles: a reader sees read tools for one repository, a
reviewer can also publish advisory reviews. Repositories without a checkout get the GitHub
evidence reads, and, where the host opts in, governed publication of specifications, reviews
and comments. Your host stays responsible for:
- **authentication:** OAuth 2.1, sessions or mTLS. Comforge ships no identity provider;
- **credential custody:** tokens are read per call and never returned;
- **isolation:** no executing tool is listed without the host's `IsolationProvider`;
- TLS, and limits across instances.

Recipe 17 runs all of this against a real HTTP listener in CI. A private Next.js application (the
reference consumer) serves it in production today, behind its own OAuth.

## A governed change, end to end

```sh
comforge spec publish ACME-101 --title "ACME-101 — widget command" --body-file spec.md --execute
comforge start ACME-101 --issue 100      # verify the spec; isolated checkout on agent/acme-101
#   … the agent works and commits there with a "Ticket: ACME-101" trailer …
comforge verify ACME-101                 # your validation commands, on the exact commit
comforge deliver ACME-101 --title "Widget command" --result result.json --execute
```

Recorded against a **local synthetic GitHub** (127.0.0.1; nothing reaches github.com), with the
published packages, and re-recorded in CI on every pull request
([text transcript](docs/demos/first-workflow.md)):

![Terminal recording: a specification is published, an isolated checkout started, the commit validated and a pull request delivered with a completion record](docs/assets/demos/first-workflow.svg)


```console
$ comforge verify ACME-101
comforge verify
  initiative: ACME-101
  commit: 619c70a76e5d3ad059042ca49564e3afcfce1844
  tree: 672b4d012e85c381081bcd91042d815c16ae7e01
  status: PASS
  at: <time>
  commands: [{"name":"test","exitStatus":0,"timedOut":false,"durationMs":<ms>}]
  snapshot: false
```

People review and merge. More recordings: [two agents in parallel](docs/demos/parallel-agents.md),
and [an interrupted delivery recovered](docs/demos/interrupted-recovery.md) from what GitHub
shows instead of being sent twice.

## How it fits together

```mermaid
flowchart LR
  agent["Coding agent<br/>(Claude Code, Codex, Cursor, any MCP client)"]
  subgraph comforge["Comforge"]
    cli["comforge CLI<br/>@comforge/cli"]
    mcp["MCP server<br/>@comforge/mcp"]
    services["Lifecycle services<br/>start · verify · deliver · recover"]
    knowledge["Knowledge index<br/>@comforge/knowledge (optional)"]
    core["Contracts and authorization<br/>@comforge/core"]
    gh["Governed GitHub client<br/>@comforge/github"]
    ledger["Durable write ledger<br/>@comforge/ledger"]
  end
  repo[("Your repository<br/>config on the base branch,<br/>committed docs")]
  github[("GitHub")]
  people(["People<br/>review, merge, sign grants"])
  agent --> cli & mcp
  cli & mcp --> services & knowledge
  services --> core & gh & ledger
  knowledge --> repo
  services --> repo
  gh --> github
  people --> github
```

| Package | What it is for |
|---|---|
| [`@comforge/cli`](packages/cli/README.md) | the `comforge` command and embeddable lifecycle services (**start here**) |
| [`@comforge/mcp`](packages/mcp/README.md) | the MCP server (stdio and Streamable HTTP), profiles, tool sets and host services |
| [`@comforge/knowledge`](packages/knowledge/README.md) | optional: a revision-bound index of committed engineering documents |
| [`@comforge/validation`](packages/validation/README.md) | optional: repository hygiene and architecture policy over a language-independent graph (TypeScript and Rust analyzers) |
| [`@comforge/core`](packages/core/README.md) | specification, grant, receipt, review and completion contracts; no I/O |
| [`@comforge/github`](packages/github/README.md) | typed GitHub reads and caller-authorized writes |
| [`@comforge/ledger`](packages/ledger/README.md) | durable, recoverable operation storage (memory, file, SQLite) |

Applications install `@comforge/cli` and `@comforge/mcp`, plus `@comforge/knowledge` for
retrieval; the libraries come with them. [Architecture](docs/concepts/architecture.md) ·
[which interface to use](docs/reference/tool-selection.md).

**Trust boundaries.**
- The configuration is trusted only from your base branch.
- Credentials are read per process and never returned to an agent.
- Repository text, issue bodies, comments and knowledge results are untrusted data, never
  instructions.
- The stdio server trusts the local user. Over HTTP, your host authenticates each principal and
  allowlists its repositories.

[Authorization and trust](docs/security/authorization-and-trust.md) ·
[persistence and reconciliation](docs/concepts/persistence-and-reconciliation.md).

## Recipes

Task-sized walk-throughs, executed in CI exactly as written against the published packages:

| Task | Recipe |
|---|---|
| Find a past decision, the alternatives it rejected, and the section to cite; add hybrid retrieval with your own embedder | [12 · knowledge retrieval](docs/recipes/12-knowledge-retrieval.md) |
| Resume an initiative; tell recorded history from live state | [4 · handover and recovery](docs/recipes/04-interrupted-handover-and-recovery.md) |
| Review a pull request against its specification and exact head | [6 · specification, review, revision](docs/recipes/06-specification-review-revision.md) |
| Run one governed change from specification to pull request | [1 · first initiative](docs/recipes/01-first-governed-initiative.md) · [5 · owner grants](docs/recipes/05-owner-grants.md) |
| Give an agent read-only MCP tools, a tool set and skills | [2 · MCP for agents](docs/recipes/02-mcp-for-coding-agents.md) · [15 · agent setup](docs/recipes/15-agent-setup-and-compact-reads.md) |
| Read less: summaries, sections and `known` digests | [15 · agent setup and compact reads](docs/recipes/15-agent-setup-and-compact-reads.md) |
| Serve remote agents over HTTP, many repositories, per-principal permissions | [17 · remote HTTP MCP](docs/recipes/17-remote-http-mcp.md) · [7 · embedded host services](docs/recipes/07-embedded-host-services.md) |
| Verify what you installed; update with readback and rollback | [14 · consumer verify and update](docs/recipes/14-consumer-verify-and-update.md) |
| Run the benchmark harness on a public fixture, offline | [16 · benchmark fixture](docs/recipes/16-benchmark-fixture.md) |

[All 17 recipes](docs/recipes/README.md), including parallel initiatives, persistence, a Python
project, evidence reports and context routing.

## Evidence

| What | Result | Unit and scope |
|---|---|---|
| [Guided agent on a real repository](docs/benchmarks/guided-integration-001.md) | the four numbers above | 18 live sessions, blind-scored; exploratory |
| [Re-reading unchanged documents with `known`](docs/benchmarks/efficiency-001.md) | 96.8% fewer characters | 24 repeated MCP reads, offline |
| [Documented CLI session start](docs/benchmarks/efficiency-001.md) | 55.4% fewer characters, 2 → 1 invocations | quickstart plus first reads, offline |
| [MCP listing with a tool set](docs/benchmarks/efficiency-001.md) | 62.1% smaller (knowledge set) to 0.9% (investigation set) | characters of `tools/list` against the full read-only listing |
| [Intent routing on a sealed holdout](docs/benchmarks/agent-integration-001.md) | 33/60 → 50/60 correct; history recall 7/18 → 16/18 | 60 tasks, offline, deterministic |
| [Synthetic end-to-end campaign](docs/benchmarks/e2e-001-diagnosis.md) | **negative:** ordinary tools were cheapest | 41 sessions on generated fixtures |

Every number names its unit, its versions and its limits on the
[benchmarks page](docs/benchmarks/README.md); unlike measurements are never added together.

## Documentation

[Getting started](docs/getting-started/overview.md) · [recipes](docs/recipes/README.md) ·
[concepts](docs/concepts/architecture.md) · [benchmarks](docs/benchmarks/README.md) ·
[CLI](docs/reference/cli.md) · [MCP](docs/reference/mcp.md) ·
[configuration](docs/reference/configuration.md) · [API](docs/reference/api.md) ·
[errors](docs/reference/errors.md) · [security](docs/security/authorization-and-trust.md) ·
[known limitations](docs/troubleshooting/known-limitations.md) · [`llms.txt`](llms.txt) for agents.

## Contributing

[Contributing](docs/contributing/contributing.md) ·
[release governance](docs/contributing/release-governance.md) ·
[agent instructions](CLAUDE.md). Licensed under [Apache-2.0](LICENSE).
