<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/comforge-logo-dark.svg">
    <img alt="Comforge" src="docs/assets/brand/comforge-logo-light.svg" height="56">
  </picture>
</p>

<p align="center"><b>Build with agents. Govern with code.</b></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@comforge/cli"><img alt="npm @comforge/cli" src="https://img.shields.io/npm/v/@comforge/cli?label=%40comforge%2Fcli&color=0b7285"></a>
  <a href="https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@comforge/cli?color=0b7285"></a>
</p>

<p align="center">
  <a href="docs/getting-started/quickstart-cli.md">Quickstart</a> ·
  <a href="docs/guides/README.md">Guides</a> ·
  <a href="docs/recipes/README.md">Recipes</a> ·
  <a href="docs/benchmarks/README.md">Benchmarks</a> ·
  <a href="docs/README.md">All docs</a>
</p>

Coding agents are good at reading code and bad at knowing why it looks the way it does. A new
session usually doesn't know about the cache you decided against last month, or the rule that
keeps the UI away from the database. Comforge gives the agent you already use that history,
those rules and a governed path to a pull request. People keep every approval.

It runs next to your agent as a CLI, an MCP server or a TypeScript SDK. You can adopt one
capability at a time: searching history needs two packages and no configuration, while governed
GitHub writes need a committed configuration and a credential.

## Try it: search your history (read-only)

In any Git repository with committed Markdown (decision records, design notes, reports), with
Node.js 22.18+ or Bun 1.4+, Git 2.30+, on macOS or Linux:

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/knowledge
npx comforge knowledge search "decision"     # then a topic your documents discuss
```

The search reads only committed files and writes nothing but a local index in
`.comforge/knowledge/`, which Git ignores. Each result names the file, the section, the commit
that last changed it and how fresh the index is. Matching is by word: "chose" doesn't find
"choose", which is what hybrid ranking through the SDK is for. On a clean machine the install
took about 3 seconds and the first search, index included, about 1 second
([measured](docs/getting-started/quickstart-cli.md#what-this-took-on-a-clean-machine)).

![Terminal recording: an agent searches committed decisions for why prices are not cached for an hour, finds the decision record and the trial report, and reads only the rejected-alternatives section](docs/assets/demos/decision-search.svg)

<sub>Real output, re-recorded in CI on every pull request against a synthetic repository.
[Text transcript](docs/demos/decision-search.md).</sub>

## What changes when you add it

**Your agent reads what was already decided.** `comforge knowledge search` finds committed
decisions, reports and design notes, down to the section worth citing, and says which commit it
came from. It is lexical, works offline and needs no configuration. For paraphrase matching,
plug your own embedding provider in through the SDK: ranking becomes hybrid, and if the
provider fails you get the exact lexical answer. The stock CLI and MCP server stay lexical.
[Guide](docs/guides/find-decisions.md) · [hybrid demo](docs/demos/hybrid-sdk.md)

**Architecture rules your agent can't talk its way around.** Write down which parts of the code
may import which, as data. `comforge architecture check` fails the change that breaks a rule,
naming the import and the fix you wrote. TypeScript and Rust are analyzed out of the box; any
other language can hand in its own dependency graph. Missing facts never count as a pass.
[Guide](docs/guides/enforce-architecture.md) · [demo](docs/demos/architecture-check.md)

**Changes that weaken the agent's own boundaries are caught.** An agent edits the files that
decide what it may do: its permissions, its MCP servers, the CI that checks its work.
`comforge security check` compares a change against a policy read from the base branch, never
from the change. It reports a widened permission, a repointed endpoint, a removed check or a
committed credential, with the fix for each, and `verify` refuses to publish until they are fixed.
It is a check, not a sandbox: it cannot stop an agent that skips it, so the guide shows where to
enforce it. Not yet released. [Guide](docs/guides/secure-agent-changes.md) ·
[demo](docs/demos/security-blocked-regression.md)

**Bring the issues and pull requests you already have.** `comforge spec adopt` turns a
hand-written issue into a checked specification and keeps its title. `comforge adopt` takes an
open pull request at its exact head, labels the earlier commits as made outside Comforge, and
delivery updates that same pull request. [Guide](docs/getting-started/existing-repository.md) ·
[demo](docs/demos/adopt-existing-work.md)

**Agent writes are dry runs until you say otherwise.** Every Comforge command that writes to
GitHub prints its plan and does nothing without `--execute`. You decide who may execute: the
operator, or an owner-signed grant for one commit, one command and a fixed time. If one of these
writes is interrupted, Comforge reconciles it from its operation ledger and what GitHub shows
before anything is retried. That is reconciliation, not exactly-once delivery
([limits](docs/concepts/persistence-and-reconciliation.md)). Comforge never merges, approves or
deploys. [Guide](docs/guides/govern-writes.md) · [demo](docs/demos/interrupted-recovery.md)

**Evidence you can still check next month.** Validation runs on the exact committed head. A
report's facts are generated and pinned by an evidence manifest, so an edit after delivery fails
`comforge report verify`. A new session resumes a ticket from its recorded state instead of from
someone's memory. [Guide](docs/guides/verify-evidence.md) ·
[demo](docs/demos/evidence-history.md)

## Give your agent the same history

```sh
npx comforge init --write                                 # writes comforge.config.json (detected)
npx comforge agent install --client claude-code --write   # writes four skills under .claude/skills/
```

These two commands write files in your working tree and nothing to GitHub. `init` reads the
owner and name from your GitHub `origin` remote; without one it writes nothing and tells you
which fields to set. Review the files like code, commit them, then ask your agent a "why"
question about your repository.

Next:
- the MCP server, governed GitHub changes and other package managers: the
  [quickstart](docs/getting-started/quickstart-cli.md);
- a repository with open issues and pull requests: [adopting existing
  work](docs/getting-started/existing-repository.md).

## How you connect it

![Diagram: the coding agent you already use reaches Comforge through the CLI, MCP over stdio, remote MCP over HTTP or the TypeScript SDK; these give it five capabilities over your repository; people review and merge](docs/assets/diagrams/relationship.svg)

| Interface | For |
|---|---|
| `comforge` (CLI) | you, your scripts and CI, and agents that run shell commands |
| `comforge-mcp` (MCP over stdio) | a local agent client. Registration was verified with Claude Code 2.1.276 and Codex CLI 0.144.6, not a full session. Other clients are untested: the server speaks standard MCP, and CI checks the handshake and tool calls with the MCP SDK's own client. Cursor has an untested guide ([agent setup](docs/integrations/README.md)) |
| Remote MCP over HTTP (`createHttpHandler`) | hosted agents, behind your own authentication ([recipe 17](docs/recipes/17-remote-http-mcp.md)) |
| TypeScript SDK | your own server or platform ([recipe 7](docs/recipes/07-embedded-host-services.md)) |

Comforge has no model. It isn't a coding agent, a sandbox or a code index: for where code lives
and what it does, your agent's own search is faster and always current. It supports GitHub only,
on macOS and Linux ([known limitations](docs/troubleshooting/known-limitations.md)).

## Does it help?

We ran one exploratory campaign of 18 blind-scored Claude Code sessions: six tasks in one private
repository, one model, one repetition each, lexical retrieval only. Against Claude Code on its
own, the guided setup (the MCP server, its skills and a short guidance file) measured:
- 35.5% fewer input-equivalent tokens;
- 34.4% lower hypothetical cache-neutral cost;
- 27.6% less elapsed time;
- blind quality 4.25 vs 3.83 / 5.

![Bar chart: input-equivalent tokens 11.56M vanilla, 10.56M passive, 7.46M guided; cache-neutral cost $24.22, $22.14, $15.88; elapsed time 17.63, 15.67, 12.75 minutes](docs/assets/charts/guided.svg)

The gains came from the history and handover tasks. Plain Claude Code scored highest on the
security task, and citation accuracy did not improve. A separate synthetic campaign found
ordinary tools cheapest. Read this as one data point, not a general saving: the
[method, every task and the counterexamples](docs/benchmarks/guided-integration-001.md) are
public, the repository is not.

Comforge was extracted from a private production application built with coding agents. Its
[case study](docs/case-studies/reference-consumer.md) covers what adopting the packages
changed there, gross and net.

## Packages

| Package | What it is for |
|---|---|
| [`@comforge/cli`](packages/cli/README.md) | the `comforge` command and the lifecycle services behind it. **Start here.** |
| [`@comforge/mcp`](packages/mcp/README.md) | the MCP server, over stdio or Streamable HTTP |
| [`@comforge/knowledge`](packages/knowledge/README.md) | optional: search committed decisions and reports |
| [`@comforge/validation`](packages/validation/README.md) | optional: hygiene and architecture policy checks |
| [`@comforge/artifacts`](packages/artifacts/README.md) | optional: exchange files with people and agents on issues and pull requests |
| [`@comforge/core`](packages/core/README.md) | the contracts: specifications, grants, reviews, completion records |
| [`@comforge/github`](packages/github/README.md) | typed GitHub reads and caller-authorized writes |
| [`@comforge/ledger`](packages/ledger/README.md) | durable, recoverable records of every write |

Applications install `@comforge/cli`, plus `@comforge/mcp`, `@comforge/knowledge` or
`@comforge/validation` as needed; the libraries come with them.
[Architecture](docs/concepts/architecture.md).

## Documentation

[Getting started](docs/getting-started/overview.md) · [guides](docs/guides/README.md) ·
[recipes](docs/recipes/README.md) · [demos](docs/demos/README.md) ·
[CLI](docs/reference/cli.md) · [MCP](docs/reference/mcp.md) ·
[configuration](docs/reference/configuration.md) · [API](docs/reference/api.md) ·
[security](docs/security/authorization-and-trust.md) · [benchmarks](docs/benchmarks/README.md) ·
[`llms.txt`](llms.txt) for agents

[Contributing](docs/contributing/contributing.md) · [writing guide](docs/contributing/writing.md)
· [agent instructions](CLAUDE.md). Licensed under [Apache-2.0](LICENSE).
