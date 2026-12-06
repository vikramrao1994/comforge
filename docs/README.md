# Comforge documentation

Comforge gives the coding agents you already use your repository's history, rules they can't
edit, verified files to hand each other, and a governed path to a pull request. Start with the
[quickstart](getting-started/quickstart-cli.md); if you're deciding whether it fits, read the
[overview](getting-started/overview.md).

## Start

- [Overview](getting-started/overview.md): what it is, what it isn't, when to use it
- [Quickstart](getting-started/quickstart-cli.md): read-only search first, then governed changes
- [Adopting an existing repository](getting-started/existing-repository.md): open issues and pull requests, in place
- [Try it and tell us](getting-started/try-it.md): one starting point in a throwaway repository, and the questions we want answered
- [MCP quickstart](getting-started/quickstart-mcp.md): the server and its profiles
- Agent setup: [overview](integrations/README.md) · [Claude Code](integrations/claude-code.md) ·
  [Codex](integrations/codex.md) · [OpenCode](integrations/opencode.md) · [Cursor](integrations/cursor.md) · [other MCP clients](integrations/generic.md)

## Guides

[All guides](guides/README.md) · [find past decisions](guides/find-decisions.md) ·
[enforce architecture](guides/enforce-architecture.md) · [govern agent writes](guides/govern-writes.md) ·
[verify evidence](guides/verify-evidence.md) · [secure agent changes](guides/secure-agent-changes.md) ·
[exchange files between agents](guides/exchange-artifacts.md)

## Demos

Real output, re-recorded in CI against a synthetic GitHub. [Index](demos/README.md):
[decision search](demos/decision-search.md) · [hybrid SDK](demos/hybrid-sdk.md) ·
[architecture check](demos/architecture-check.md) · [adopt existing work](demos/adopt-existing-work.md) ·
[evidence history](demos/evidence-history.md) · [first workflow](demos/first-workflow.md) ·
[parallel agents](demos/parallel-agents.md) · [interrupted recovery](demos/interrupted-recovery.md) ·
[security regression blocked](demos/security-blocked-regression.md) · [accidental push stopped](demos/tool-call-hook.md) ·
[artifact exchange](demos/artifact-exchange.md)

## Recipes

Executable walk-throughs, run in CI against the published packages. [Index by task](recipes/README.md):
[1 first initiative](recipes/01-first-governed-initiative.md) ·
[2 MCP for agents](recipes/02-mcp-for-coding-agents.md) ·
[3 parallel initiatives](recipes/03-parallel-initiatives.md) ·
[4 handover and recovery](recipes/04-interrupted-handover-and-recovery.md) ·
[5 owner grants](recipes/05-owner-grants.md) ·
[6 specification, review, revision](recipes/06-specification-review-revision.md) ·
[7 embedded host](recipes/07-embedded-host-services.md) ·
[8 persistence](recipes/08-file-and-sqlite-persistence.md) ·
[9 Python project](recipes/09-non-typescript-project.md) ·
[10 npm release](recipes/10-governed-npm-release.md) ·
[11 context routing](recipes/11-context-routing.md) ·
[12 knowledge retrieval](recipes/12-knowledge-retrieval.md) ·
[13 evidence report](recipes/13-evidence-report.md) ·
[14 consumer verify and update](recipes/14-consumer-verify-and-update.md) ·
[15 agent setup and compact reads](recipes/15-agent-setup-and-compact-reads.md) ·
[16 benchmark fixture](recipes/16-benchmark-fixture.md) ·
[17 remote HTTP MCP](recipes/17-remote-http-mcp.md) ·
[18 brownfield adoption](recipes/18-brownfield-adoption.md) ·
[19 secure agent changes](recipes/19-secure-agent-changes.md) ·
[20 artifact exchange](recipes/20-artifact-exchange.md)

## Evidence

- [Benchmarks](benchmarks/README.md): every measurement with its unit, versions and limits
  - [guided agent on a real repository](benchmarks/guided-integration-001.md) (exploratory, blind-scored)
  - [synthetic campaign diagnosis](benchmarks/e2e-001-diagnosis.md) (negative)
  - [context and round trips](benchmarks/efficiency-001.md) · [agent integration](benchmarks/agent-integration-001.md) (offline components)
  - [generated summary](benchmarks/summary.md) · [methodology](benchmarks/methodology.md)
- [Case study: the reference consumer](case-studies/reference-consumer.md), including one feature
  built by two agents through exchanged files
- [Security scenarios and timings](../evidence/security-001/) (synthetic fixtures; one private
  repository for timing)

## Concepts

- [Architecture](concepts/architecture.md): the eight packages and how they fit
- [Artifact exchange](concepts/artifact-exchange.md): files between people and agents on issues and pull requests, verified manifests, native GitHub storage first
- [Engineering knowledge](concepts/engineering-knowledge.md): the index of committed documents, lexical and hybrid
- [Repository policy](concepts/repository-policy.md): hygiene and architecture rules as data
- [Agent security](concepts/agent-security.md): what `comforge security` protects, the threat it assumes, and its limits
- [Tool-call enforcement](concepts/tool-call-enforcement.md) (cli 0.17.0+): the opt-in Claude Code hook that denies direct pushes and GitHub writes before they run, its threat model and residual bypasses
- [Protocols and runtime authority](concepts/protocols-and-authority.md): specifications, grants, receipts, reviews, completion records
- [Persistence and reconciliation](concepts/persistence-and-reconciliation.md): the write ledger and `recover`
- [Host services](concepts/host-services.md): embedding the services in your own server

## Reference

Exact and complete. [Index](reference/README.md) · [CLI](reference/cli.md) · [MCP](reference/mcp.md) ·
[configuration](reference/configuration.md) · [API](reference/api.md) ·
[core walkthrough](reference/core.md) · [errors](reference/errors.md) ·
[which interface to use](reference/tool-selection.md) · [compatibility](reference/compatibility.md) ·
[capability registry](capabilities.json) (every command and tool, mapped to its guide, demo and limits)

Generated from the contracts: [CLI commands](reference/inventory/cli-commands.md) ·
[CLI errors](reference/inventory/cli-errors.md) · [MCP tools](reference/inventory/mcp-tools.md) ·
[MCP errors](reference/inventory/mcp-errors.md) ·
[configuration keys](reference/inventory/configuration.md) · [API inventory](reference/inventory/api.md)

Per-package references are the package READMEs: [cli](../packages/cli/README.md),
[mcp](../packages/mcp/README.md), [knowledge](../packages/knowledge/README.md),
[validation](../packages/validation/README.md), [artifacts](../packages/artifacts/README.md),
[core](../packages/core/README.md),
[github](../packages/github/README.md), [ledger](../packages/ledger/README.md).

## Security and limits

[Authorization and trust](security/authorization-and-trust.md) ·
[known limitations](troubleshooting/known-limitations.md) ·
[troubleshooting](troubleshooting/troubleshooting.md) ·
[migration and recovery](troubleshooting/migration-and-recovery.md)

## Contributing

[Contributing](contributing/contributing.md) · [writing guide](contributing/writing.md) ·
[visual identity and assets](contributing/visual-identity.md) ·
[the knowledge map](contributing/knowledge.md) · [what enforces what](contributing/enforcement.md) ·
[reuse of the published harness](contributing/reuse.md) ·
[release governance](contributing/release-governance.md) ·
[CI and impact routing](contributing/ci.md) ·
[release publisher transition](contributing/release-transition.md) ·
[the developer website](contributing/website.md) and [its frontend rules](contributing/website-frontend.md) · [decisions](decisions/) ·
reports: [documentation-001](reports/documentation-001.md), [documentation-002](reports/documentation-002.md),
[documentation-003](reports/documentation-003.md),
[developer-experience-001](reports/developer-experience-001.md)

Status labels used throughout: **published** (in a released npm version), **implemented** (on
`main`, not yet released), **experimental** (validated only in synthetic or rehearsal runs),
**planned** (not built).
