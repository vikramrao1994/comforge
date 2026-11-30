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
plus its skills and a short guidance file) compared with the client on its own as follows:

| Against vanilla Claude Code, summed over six tasks | Guided |
|---|---|
| Input-equivalent tokens (input + cache creation + cache read) | **35.5% fewer input-equivalent tokens** |
| Hypothetical cost at list rates, cache effects removed | **34.4% lower hypothetical cache-neutral cost** |
| Wall-clock time | **27.6% less elapsed time** |
| Mean score of two blind assessors | **blind quality 4.25 vs 3.83 / 5** (passive MCP only: 4.00) |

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
| **Remember** | Committed decisions, reports and architecture notes are indexed with their revision and freshness, so an agent searches and cites prior work, section by section, before it starts. Lexical by default; hybrid with an embedder you supply, falling back to lexical on its own. |
| **Coordinate** | Each ticket gets its own checkout and branch. State lives in the repository, not in a session, so another agent or person resumes from the same record. Deterministic routing tells a session which kind of task it has and where to start, and sends code questions back to the agent's own tools. |
| **Govern** | Work starts from a published specification whose digest is checked. Every GitHub write is a dry run until `--execute`, and is allowed by the operator or an owner-signed grant scoped to a head, a command and an expiry. Comforge never merges, approves, deploys or closes an issue. |
| **Verify** | Your validation commands run on the exact committed head. Completion records are checked against the specification and read back. Reports carry generated facts and an evidence manifest. Installed packages are verified against a lock record and their provenance. |

**Context efficiency runs through all four.** Tool sets list only one task kind's tools. Reads
are summary-first and section-level. A `known` digest turns an unchanged re-read into a short
marker. A CLI `--agent` mode prints compact JSON.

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

Node.js ≥ 22.18 or Bun ≥ 1.4, Git ≥ 2.30, a repository whose `origin` is on GitHub. In a clean
repository:

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge init --write       # writes comforge.config.json, detected from the repository
git add comforge.config.json package.json package-lock.json && git commit -m "chore: comforge"
git push origin main            # start and the MCP server trust the configuration only on the base branch
npx comforge doctor             # read-only checks: runtime, Git, configuration, credential
```

Then pick what you need:

```sh
npx comforge knowledge search "why do we cache widgets"         # engineering memory, offline
npx comforge context --task "why was the cache decided" --agent  # which kind of task, where to start
npx comforge agent install --client claude-code --mcp --write    # skills + a read-only .mcp.json entry
```

This was verified in a fresh repository with the released packages. You write no configuration
by hand: `init` generates a 32-line `comforge.config.json`, and `agent install` generates four
skills (52 lines) and a 15-line `.mcp.json`. `knowledge` and the MCP server need no credential or
network. GitHub writes stay refused until you choose an authorization mode
([details and the measured setup](docs/getting-started/quickstart-cli.md)).

## A governed change, end to end

```sh
comforge spec publish ACME-101 --title "ACME-101 — widget command" --body-file spec.md --execute
comforge start ACME-101 --issue 100      # verify the spec; isolated checkout on agent/acme-101
#   … the agent works and commits there with a "Ticket: ACME-101" trailer …
comforge verify ACME-101                 # your validation commands, on the exact commit
comforge deliver ACME-101 --title "Widget command" --result result.json --execute
```

Recorded output against a local synthetic GitHub ([full transcript](docs/demos/first-workflow.md)):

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

People review and merge. When an answer is lost mid-write, `comforge recover` settles it from
what GitHub shows instead of sending it twice
([demo](docs/demos/interrupted-recovery.md)).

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
| Find a past decision, the alternatives it rejected, and the section to cite | [12 · knowledge retrieval](docs/recipes/12-knowledge-retrieval.md) |
| Resume an initiative; tell recorded history from live state | [4 · handover and recovery](docs/recipes/04-interrupted-handover-and-recovery.md) |
| Review a pull request against its specification and exact head | [6 · specification, review, revision](docs/recipes/06-specification-review-revision.md) |
| Run one governed change from specification to pull request | [1 · first initiative](docs/recipes/01-first-governed-initiative.md) · [5 · owner grants](docs/recipes/05-owner-grants.md) |
| Give an agent read-only MCP tools, a tool set and skills | [2 · MCP for agents](docs/recipes/02-mcp-for-coding-agents.md) · [15 · agent setup](docs/recipes/15-agent-setup-and-compact-reads.md) |
| Read less: summaries, sections and `known` digests | [15 · agent setup and compact reads](docs/recipes/15-agent-setup-and-compact-reads.md) |
| Host many repositories behind your own identity | [7 · embedded host services](docs/recipes/07-embedded-host-services.md) |
| Verify what you installed; update with readback and rollback | [14 · consumer verify and update](docs/recipes/14-consumer-verify-and-update.md) |
| Run the benchmark harness on a public fixture, offline | [16 · benchmark fixture](docs/recipes/16-benchmark-fixture.md) |

[All 16 recipes](docs/recipes/README.md), including parallel initiatives, persistence, a Python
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
