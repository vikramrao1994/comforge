<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/comforge-logo-dark.svg">
    <img alt="Comforge" src="docs/assets/brand/comforge-logo-light.svg" height="56">
  </picture>
</p>

<h3 align="center">The engineering control plane for AI coding agents.</h3>

<p align="center">
  Persistent engineering knowledge, governed execution and verifiable outcomes for agent work
  in your GitHub repository. Agents find prior decisions before they start, work in isolated
  checkouts, validate the exact commit, and deliver pull requests with records you can check.
  Every approval stays with people.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@comforge/cli"><img alt="npm @comforge/cli" src="https://img.shields.io/npm/v/@comforge/cli?label=%40comforge%2Fcli&color=0b7285"></a>
  <a href="https://www.npmjs.com/package/@comforge/mcp"><img alt="npm @comforge/mcp" src="https://img.shields.io/npm/v/@comforge/mcp?label=%40comforge%2Fmcp&color=0b7285"></a>
  <a href="https://www.npmjs.com/package/@comforge/knowledge"><img alt="npm @comforge/knowledge" src="https://img.shields.io/npm/v/@comforge/knowledge?label=%40comforge%2Fknowledge&color=0b7285"></a>
  <a href="https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@comforge/cli?color=0b7285"></a>
  <a href="docs/reference/compatibility.md"><img alt="Node version" src="https://img.shields.io/node/v/@comforge/cli?color=0b7285"></a>
</p>

<p align="center">
  <a href="docs/getting-started/quickstart-cli.md">Quickstart</a> ·
  <a href="docs/recipes/README.md">Recipes</a> ·
  <a href="docs/integrations/claude-code.md">Claude Code</a> ·
  <a href="docs/benchmarks/README.md">Benchmarks</a> ·
  <a href="docs/reference/README.md">Reference</a>
</p>

## Govern · Coordinate · Verify · Remember

| | |
|---|---|
| **Govern** | Work starts from a published specification whose digest is checked. Every GitHub write is a dry run until `--execute`, and is allowed by the operator or by an owner-signed grant scoped to a head, a command and an expiry. MCP tool profiles limit what a client can call. Comforge never merges, approves, deploys or closes an issue. |
| **Coordinate** | Each ticket gets its own checkout and branch, so parallel agents never share a working tree. State lives in the repository, not in an agent's memory: another session or agent continues from durable state with the same commands. |
| **Verify** | Your validation commands run on the exact committed head, and the result is recorded against that commit. Completion records are checked against the specification and read back. Reports carry machine-generated facts and an evidence manifest. Installed Comforge packages are verified against a lock record. |
| **Remember** | Committed decisions, reports and architecture notes are indexed with explicit freshness and provenance, so an agent finds and cites prior work before it starts. Retrieval is lexical by default, or hybrid with an embedder you supply, and falls back to lexical by itself. |

## Install

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge init            # preview the configuration detected from your repository
npx comforge init --write    # write comforge.config.json; commit and push it to your base branch
npx comforge doctor          # read-only checks: runtime, Git, configuration, credential
```

Node.js ≥ 22.18 or Bun ≥ 1.4, Git ≥ 2.30, macOS or Linux, and a repository on github.com or GitHub
Enterprise. `@comforge/knowledge` is optional. Comforge reads its configuration from your base
branch, never from a working tree.

## A first governed workflow

```sh
comforge spec publish ACME-101 --title "ACME-101 — widget command" --body-file spec.md --execute
comforge start ACME-101 --issue 100          # isolated checkout on agent/acme-101
#   … the agent works in that checkout and commits with a "Ticket: ACME-101" trailer …
comforge verify ACME-101                     # your validation commands, on the exact commit
comforge deliver ACME-101 --title "Widget command" --result result.json --execute
```

Real output of the last two steps, recorded with the published packages against a local
synthetic GitHub ([full transcript](docs/demos/first-workflow.md)):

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

```console
$ comforge deliver ACME-101 --title "Widget command" --result result.json --execute | grep -v '^  stages:'
comforge deliver
  initiative: ACME-101
  executed: true
  delivery: complete
  attempt: 1
  pullRequest: 101
```

The complete, tested version, with the configuration and the completion result, is
[recipe 1](docs/recipes/01-first-governed-initiative.md). To give Claude Code the same tools over
MCP, see [Claude Code](docs/integrations/claude-code.md) and [recipe 2](docs/recipes/02-mcp-for-coding-agents.md).

## What you get

- **Isolated, resumable work.** `start` verifies the specification and creates a fresh checkout on
  its own branch. `status` shows any initiative's state to any session.
- **Validation of the exact code.** `verify` runs the trusted commands from your base branch on the
  committed head, in a clean snapshot.
- **Safe publication.** `deliver` publishes only a validated head, one pull request and one
  completion record. Each write is recorded before it is sent and is idempotent on retry.
- **Recovery, not duplicates.** When an answer is lost, `recover` settles the write from what
  GitHub shows instead of sending it again. This is reconciliation, not an exactly-once guarantee.
- **Scoped authorization.** The configuration lists the writes it allows and who authorizes them:
  the operator, or an owner-signed grant bound to a head, a command and an expiry.
- **Advisory reviews.** Reviews are comments bound to the reviewed head, flagged stale when it
  moves, and never native approvals.
- **Deterministic evidence.** `comforge report` generates a report's facts from observations,
  hashes the report and its evidence into a manifest, and catches a hand-edited fact.
- **Engineering knowledge.** `comforge knowledge` and the MCP tools `comforge_knowledge_search`, `comforge_knowledge_get` and
  `comforge_knowledge_status` search
  committed Markdown. Every answer carries its revision and freshness, and only committed text
  counts as evidence.
- **MCP, local or remote.** `comforge-mcp` serves one or many repositories over stdio. Your server
  can mount the Streamable HTTP handler with its own authentication and per-principal repository
  allowlists. Reads, reviews and specification publication also work without a checkout.
- **Verified supply chain.** `comforge consumer verify` proves your installed Comforge packages
  match their lock record and provenance. `consumer update` reads a new release back before
  installing it, and restores everything on failure.
- **Portable.** Node.js and Bun, macOS and Linux, any language's repository: validation commands
  are yours.

## See it run

Recorded from executable scenarios against the published packages and a local synthetic
GitHub. Each has a text transcript, and CI re-records them on every pull request.

<details>
<summary><b>First governed workflow</b>: specification to pull request (<a href="docs/demos/first-workflow.md">transcript</a>)</summary>

![First governed workflow](docs/assets/demos/first-workflow.svg)

</details>

<details>
<summary><b>Parallel agent development</b>: two tickets, two checkouts (<a href="docs/demos/parallel-agents.md">transcript</a>)</summary>

![Parallel agent development](docs/assets/demos/parallel-agents.svg)

</details>

<details>
<summary><b>Interrupted-agent recovery</b>: a lost answer reconciled, no duplicate pull request (<a href="docs/demos/interrupted-recovery.md">transcript</a>)</summary>

![Interrupted-agent recovery](docs/assets/demos/interrupted-recovery.svg)

</details>

## Packages

| Package | What it is for |
|---|---|
| [`@comforge/cli`](packages/cli/README.md) | the `comforge` command and embeddable lifecycle services (**start here**) |
| [`@comforge/mcp`](packages/mcp/README.md) | the MCP server (stdio and HTTP), tool profiles and host services |
| [`@comforge/knowledge`](packages/knowledge/README.md) | optional: a searchable, revision-bound index of committed engineering documents |
| [`@comforge/core`](packages/core/README.md) | lifecycle contracts and authorization, with no I/O |
| [`@comforge/github`](packages/github/README.md) | typed, governed GitHub operations |
| [`@comforge/ledger`](packages/ledger/README.md) | durable, recoverable operation storage (file and SQLite) |

Applications depend on `@comforge/cli` and `@comforge/mcp`, and add `@comforge/knowledge` for
retrieval; the libraries come with them. [Which interface to use](docs/reference/tool-selection.md).

## How it works

![Architecture: three interfaces over one set of lifecycle services, built on core, github and ledger](docs/assets/diagrams/architecture.svg)

![Lifecycle: spec publish, start, the agent's commits, verify, deliver; people review and merge; cleanup. An interrupted run exits 4 and is reconciled with recover.](docs/assets/diagrams/lifecycle.svg)

**Trust boundaries.** The configuration is trusted only from your base branch. Credentials are
read per process and never returned to an agent. Repository text, issue bodies, comments and
knowledge results are untrusted data, never instructions. The stdio server trusts the local
user; over HTTP your host authenticates each request and supplies isolation for executing tools.
[Authorization and trust](docs/security/authorization-and-trust.md) ·
[architecture](docs/concepts/architecture.md) ·
[persistence and reconciliation](docs/concepts/persistence-and-reconciliation.md)

## Recipes and examples

Each recipe is a complete task, executed in CI exactly as written against the published packages:
[first initiative](docs/recipes/01-first-governed-initiative.md) ·
[MCP for agents](docs/recipes/02-mcp-for-coding-agents.md) ·
[parallel initiatives](docs/recipes/03-parallel-initiatives.md) ·
[interrupted handover and recovery](docs/recipes/04-interrupted-handover-and-recovery.md) ·
[owner grants](docs/recipes/05-owner-grants.md) ·
[specification, review, revision](docs/recipes/06-specification-review-revision.md) ·
[embedded and HTTP host](docs/recipes/07-embedded-host-services.md) ·
[file and SQLite persistence](docs/recipes/08-file-and-sqlite-persistence.md) ·
[a Python project](docs/recipes/09-non-typescript-project.md) ·
[governed npm release](docs/recipes/10-governed-npm-release.md) ·
[context routing](docs/recipes/11-context-routing.md) ·
[knowledge retrieval](docs/recipes/12-knowledge-retrieval.md) ·
[evidence report](docs/recipes/13-evidence-report.md) ·
[consumer verify and update](docs/recipes/14-consumer-verify-and-update.md)

Example consumers ([`examples/`](examples/)) install each package from its packed tarball and run
under Node.js and Bun in CI: [`cli-consumer`](examples/cli-consumer/README.md),
[`mcp-consumer`](examples/mcp-consumer/README.md) (stdio for two repositories, and HTTP),
[`knowledge-consumer`](examples/knowledge-consumer/), [`core-consumer`](examples/core-consumer/),
[`github-consumer`](examples/github-consumer/) and [`ledger-consumer`](examples/ledger-consumer/).

## Benchmarks

Measured with the current releases (`@comforge/cli` 0.9.0, `@comforge/mcp` 0.7.1,
`@comforge/knowledge` 0.1.0) on a synthetic repository. These are characters of single calls,
not agent sessions:

| Measurement | Unit | Result |
|---|---|---|
| `--compact-discovery`, read-only (13 tools) | characters of `tools/list` | 40.7% fewer |
| `--compact-discovery`, executor + publisher (21 tools) | characters of `tools/list` | 36.2% fewer |
| CLI `--compact`, every initiative's status | characters of stdout | 30.1% fewer |
| CLI `--compact`, one initiative's status | characters of stdout | 23.9% fewer |
| MCP vs compact CLI JSON, equivalent content | characters | MCP **27.5% larger** |

**The one end-to-end result so far is negative.** In a compact, exploratory campaign of 41
Claude Code runs on synthetic tasks (2026-11-29), ordinary tools completed every task with the
fewest tokens, the least time and the lowest API-equivalent cost.

| Final stage, 2 repetitions per task | Completed | Tokens per success vs ordinary tools (T7, T8, T9, T10) |
|---|---|---|
| A ordinary tools | 10 / 10 | baseline (110k–206k) |
| B CLI | 10 / 10 | +10% to +278% |
| E MCP with hybrid knowledge | 8 / 10 (failed the handover task twice) | +105% to +164% |

No token-saving or effectiveness claim is made. The [diagnosis](docs/benchmarks/e2e-001-diagnosis.md)
covers where the extra tokens went, a read defect found and fixed in `@comforge/mcp` (unreleased)
and the evaluator amendment. A 20-run governance comparison is pre-registered and not run.

![Bar chart: characters before and after compact output with the current releases, including where MCP is larger than the CLI](docs/assets/charts/current.svg)

[All charts, versions and units](docs/benchmarks/summary.md) ·
[method, provenance and limits](docs/benchmarks/README.md) ·
[end-to-end methodology](docs/benchmarks/methodology.md)

## What Comforge is not

Not an autonomous agent, a model, a sandbox, a CI system or a token-compression product.
- **Isolation is the host's job.** Validation runs your code as you.
- **Recovery is reconciliation**, not an exactly-once guarantee.
- **GitHub only.** There are no Jira, GitLab or other forge integrations, and no MCP Apps UI.
- **No Windows** (use WSL).

[Known limitations](docs/troubleshooting/known-limitations.md).

## Documentation

[Documentation index](docs/README.md) · [overview](docs/getting-started/overview.md) ·
[CLI reference](docs/reference/cli.md) · [MCP reference](docs/reference/mcp.md) ·
[configuration](docs/reference/configuration.md) · [API](docs/reference/api.md) ·
[errors](docs/reference/errors.md) · [troubleshooting](docs/troubleshooting/troubleshooting.md) ·
[`llms.txt`](llms.txt) for agents. Each package has its own `CHANGELOG.md`, for example
[`@comforge/cli`](packages/cli/CHANGELOG.md).

## Contributing

[Contributing](docs/contributing/contributing.md) ·
[release governance](docs/contributing/release-governance.md) ·
[agent instructions](CLAUDE.md). Licensed under [Apache-2.0](LICENSE).
