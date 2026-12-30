# Comforge documentation

Comforge gives the coding agents you already use your repository's history, rules they can't
edit, verified files to hand each other, and a governed path to a pull request. **New here?
Start with the [quickstart](getting-started/quickstart-cli.md)**: a first search in any Git
repository takes a few minutes and needs no account or credential.

<a id="start"></a>

## Choose what you want to do

| You want to | Start with | Then |
|---|---|---|
| **Set up a repository** with your agent | [set up a repository](getting-started/onboarding.md) | [setup prompt](https://comforge.dev/start) |
| **Use Comforge with a coding agent** (Claude Code, Codex, OpenCode) | [set up your agent](integrations/README.md) | [search your decisions](guides/find-decisions.md) · [govern agent writes](guides/govern-writes.md) |
| **Integrate the TypeScript SDK** in your own program | [use the SDK](integrations/typescript.md) | [hybrid retrieval](guides/hybrid-retrieval.md) · [API reference](reference/api.md) |
| **Protect your repository** from changes that weaken it | [block security regressions](guides/secure-agent-changes.md) | [enforce architecture](guides/enforce-architecture.md), [audit a repository's health](guides/audit-repository.md) |
| **Find and verify evidence** of what was decided and delivered | [search your decisions](guides/find-decisions.md) | [verify evidence](guides/verify-evidence.md) · [exchange files](guides/exchange-artifacts.md) |

Deciding whether it fits? Read the [overview](getting-started/overview.md) and
[which interface to use](reference/tool-selection.md). Already have open issues and pull
requests? [Adopt them in place](getting-started/existing-repository.md).

## Guides

One task per page, with the steps, real output and fixes: [all guides](guides/README.md).

- [Search your repository's decisions](guides/find-decisions.md) ·
  [add hybrid retrieval](guides/hybrid-retrieval.md)
- [Enforce architecture](guides/enforce-architecture.md) ·
  [block security regressions](guides/secure-agent-changes.md)
- [Govern agent writes](guides/govern-writes.md) · [run an initiative test-first](guides/run-test-first.md) ·
  [verify evidence](guides/verify-evidence.md) ·
  [exchange files between agents](guides/exchange-artifacts.md) · [check models of your own rules](guides/verify-your-own-models.md) ·
  [run authorized work with a local agent dispatcher](guides/local-dispatch.md) ·
  [run it from the desktop application](guides/dispatcher-desktop.md)
- Agent setup: [Claude Code](integrations/claude-code.md) · [Codex](integrations/codex.md) ·
  [OpenCode](integrations/opencode.md) · [Cursor](integrations/cursor.md) ·
  [other MCP clients](integrations/generic.md) · [MCP server](getting-started/quickstart-mcp.md) ·
  [TypeScript SDK](integrations/typescript.md)

## Concepts

How it works and why: [architecture](concepts/architecture.md) ·
[engineering knowledge](concepts/engineering-knowledge.md) ·
[repository policy](concepts/repository-policy.md) ·
[agent security](concepts/agent-security.md) ·
[tool-call enforcement](concepts/tool-call-enforcement.md) ·
[test-driven development policy](concepts/test-driven-development.md) ·
[artifact exchange](concepts/artifact-exchange.md) ·
[protocols and runtime authority](concepts/protocols-and-authority.md) ·
[persistence and reconciliation](concepts/persistence-and-reconciliation.md) ·
[host services](concepts/host-services.md) ·
[authorization and trust](security/authorization-and-trust.md)

## Reference

Exact and complete: [CLI](reference/cli.md) · [MCP](reference/mcp.md) ·
[TypeScript API](reference/api.md) · [configuration](reference/configuration.md) ·
[errors and exit codes](reference/errors.md) · [verification models](reference/verification-models.md) and [your own](reference/consumer-models.md) · [compatibility](reference/compatibility.md) ·
[core walkthrough](reference/core.md) · [which interface to use](reference/tool-selection.md) ·
[capability registry](capabilities.json) (every command and tool, mapped to its guide, demo and
limits) · [index](reference/README.md)

Generated from the contracts: [CLI commands](reference/inventory/cli-commands.md) ·
[CLI errors](reference/inventory/cli-errors.md) · [MCP tools](reference/inventory/mcp-tools.md) ·
[MCP errors](reference/inventory/mcp-errors.md) ·
[configuration keys](reference/inventory/configuration.md) · [API inventory](reference/inventory/api.md)

Per-package references are the package READMEs: [cli](../packages/cli/README.md),
[mcp](../packages/mcp/README.md), [knowledge](../packages/knowledge/README.md),
[validation](../packages/validation/README.md), [artifacts](../packages/artifacts/README.md),
[core](../packages/core/README.md),
[github](../packages/github/README.md), [ledger](../packages/ledger/README.md).

<a id="security-and-limits"></a>

## Help and limits

[Troubleshooting](troubleshooting/troubleshooting.md) ·
[known limitations](troubleshooting/known-limitations.md) ·
[migration and recovery](troubleshooting/migration-and-recovery.md) ·
[authorization and trust](security/authorization-and-trust.md) ·
[try it and tell us what happened](getting-started/try-it.md)

<a id="demos"></a>
<a id="evidence"></a>

## Recipes, demos and evidence

- **Recipes**: the end-to-end scripts CI runs for each task, against the published packages and
  a synthetic GitHub. [Index by task](recipes/README.md).
- **TypeScript examples**: complete projects pinned to published versions, run in CI on Node.js
  and Bun: [`examples/typescript`](../examples/typescript/).
- **Demos**: real output, re-recorded in CI against a synthetic GitHub. [Index](demos/README.md):
  [decision search](demos/decision-search.md) · [hybrid SDK](demos/hybrid-sdk.md) ·
  [architecture check](demos/architecture-check.md) · [adopt existing work](demos/adopt-existing-work.md) ·
  [evidence history](demos/evidence-history.md) · [first workflow](demos/first-workflow.md) ·
  [parallel agents](demos/parallel-agents.md) · [interrupted recovery](demos/interrupted-recovery.md) ·
  [security regression blocked](demos/security-blocked-regression.md) ·
  [one change, blocked and repaired](demos/assurance-loop.md) ·
  [accidental push stopped](demos/tool-call-hook.md) · [artifact exchange](demos/artifact-exchange.md) ·
  [connected agents](demos/connected-agents.md)
- **Benchmarks**: every measurement with its unit, versions and limits
  ([index](benchmarks/README.md), [methodology](benchmarks/methodology.md),
  [generated summary](benchmarks/summary.md)): the
  [guided agent on a real repository](benchmarks/guided-integration-001.md) (exploratory,
  blind-scored), a [negative synthetic campaign](benchmarks/e2e-001-diagnosis.md),
  [context and round trips](benchmarks/efficiency-001.md) and
  [agent integration](benchmarks/agent-integration-001.md) (offline components).
- [Case study: the reference consumer](case-studies/reference-consumer.md), including one
  feature built by two agents through exchanged files.
- [Security scenarios and timings](../evidence/security-001/) (synthetic fixtures; one private
  repository for timing).

<a id="recipes"></a>

### All recipes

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

## Contributing

[Contributing](contributing/contributing.md) · [writing guide and page types](contributing/writing.md) ·
[visual identity and assets](contributing/visual-identity.md) ·
[the knowledge map](contributing/knowledge.md) · [what enforces what](contributing/enforcement.md) ·
[reuse of the published harness](contributing/reuse.md) ·
[delegation to subagents](contributing/delegation.md) ·
[release governance](contributing/release-governance.md) ·
[CI and impact routing](contributing/ci.md) ·
[release publisher transition](contributing/release-transition.md) ·
[the developer website](contributing/website.md) and [its frontend rules](contributing/website-frontend.md) · [the desktop window's frontend rules](contributing/desktop-frontend.md) · [decisions](decisions/) ·
reports: [documentation-001](reports/documentation-001.md), [documentation-002](reports/documentation-002.md),
[documentation-003](reports/documentation-003.md),
[developer-experience-001](reports/developer-experience-001.md),
[docs-ts-001](reports/docs-ts-001.md), [docs-dx-002](reports/docs-dx-002.md),
[knowledge-freshness-001](reports/knowledge-freshness-001.md),
[lifecycle-base-001](reports/lifecycle-base-001.md),
[self-governance-001](reports/self-governance-001.md),
[knowledge-cd-001](reports/knowledge-cd-001.md),
[verification-001](reports/verification-001.md),
[verification-consumer-001](reports/verification-consumer-001.md),
[validation-go-001](reports/validation-go-001.md),
[validation-polyglot-hardening-001](reports/validation-polyglot-hardening-001.md),
[homepage-002](reports/homepage-002.md),
[adoption-001](reports/adoption-001.md), [adoption-002](reports/adoption-002.md),
[homepage-003](reports/homepage-003.md),
[visual-language-001](reports/visual-language-001.md),
[tdd-001](reports/tdd-001.md),
[tdd-002](reports/tdd-002.md),
[tdd-003](reports/tdd-003.md),
[dispatch-001](reports/dispatch-001.md),
[dispatch-control-002](reports/dispatch-control-002.md),
[dispatch-control-003](reports/dispatch-control-003.md),
[dispatch-findings-001](reports/dispatch-findings-001.md),
[dispatch-hardening-001](reports/dispatch-hardening-001.md),
[dispatch-secrets-001](reports/dispatch-secrets-001.md),
[desktop-001](reports/desktop-001.md),
[website-desktop-001](reports/website-desktop-001.md),
[website-experience-001](reports/website-experience-001.md),
[desktop-ux-002](reports/desktop-ux-002.md),
[desktop-workspace-001](reports/desktop-workspace-001.md),
[desktop-permissions-001](reports/desktop-permissions-001.md),
[desktop-workflow-003](reports/desktop-workflow-003.md),
[studio-settings-001](reports/studio-settings-001.md),
[studio-visual-001](reports/studio-visual-001.md),
[studio-blank-window-001](reports/studio-blank-window-001.md),
[studio-perf-001](reports/studio-perf-001.md),
[studio-experience-001](reports/studio-experience-001.md),
[studio-agent-choreography-001](reports/studio-agent-choreography-001.md),
[repo-health-001](reports/repo-health-001.md),
[docs-rendering-001](reports/docs-rendering-001.md),
[docs-skill-001](reports/docs-skill-001.md),
[homepage-004](reports/homepage-004.md),
[mcp-modernization-001](reports/mcp-modernization-001.md),
[self-adoption-002](reports/self-adoption-002.md),
[mcp-followup-001](reports/mcp-followup-001.md),
[homepage-005](reports/homepage-005.md),
[homepage-008](reports/homepage-008.md),
[homepage-009](reports/homepage-009.md),
[homepage-010](reports/homepage-010.md),
[homepage-007](reports/homepage-007.md),
[homepage-006](reports/homepage-006.md)

Status labels used throughout: **published** (in a released npm version), **implemented** (on
`main`, not yet released), **experimental** (validated only in synthetic or rehearsal runs),
**planned** (not built).
