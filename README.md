<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/comforge-logo-dark.svg">
    <img alt="Comforge" src="docs/assets/brand/comforge-logo-light.svg" height="56">
  </picture>
</p>

<h3 align="center">Your agents. Your knowledge. Your software factory.</h3>

<p align="center">An open-source, governed software factory: build with the agents you already use, and verify what ships with independent checks and recorded evidence. It works alongside their own hooks, skills and permissions; it does not replace them.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@comforge/cli"><img alt="npm @comforge/cli" src="https://img.shields.io/npm/v/@comforge/cli?label=%40comforge%2Fcli&color=1f2937"></a>
  <a href="https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/vikramrao1994/comforge/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@comforge/cli?color=1f2937"></a>
</p>

<p align="center">
  <a href="https://comforge.dev">Website</a> ·
  <a href="docs/getting-started/quickstart-cli.md">Quickstart</a> ·
  <a href="docs/getting-started/try-it.md">Try it and tell us</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="docs/demos/README.md">Demos</a> ·
  <a href="docs/benchmarks/README.md">Benchmarks</a>
</p>

Coding agents read code well. What a new session usually can't see is why the code looks the
way it does: the cache you rejected last month, the rule that keeps the UI away from the
database, the mockup attached to the issue, or what another agent did yesterday.

Comforge gives the agents you already use (Claude Code, Codex, ChatGPT, anything that speaks
MCP or runs a shell) your engineering history. It checks their changes against rules they
cannot edit, and lets them hand each other files you can verify, through the issues and pull
requests you already have. People keep every approval. Comforge has no model of its own; it
is not a coding agent, a sandbox or an execution engine.

## Three ways to start

Each one stands alone. Node.js 22.18+ or Bun 1.4+, on macOS or Linux, in a Git repository.
Or let your agent set it up: [generate a setup prompt](https://comforge.dev/start), paste it into
your coding agent, and it follows [the setup guide](docs/getting-started/onboarding.md)
(cli 0.20.0+).

### 1. Ask your history a question

Read-only, no configuration, no credential. Works in any repository with committed Markdown
(decision records, design notes, reports):

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/knowledge
npx comforge knowledge search "decision"     # then a topic your documents discuss
```

Each result names the file, the section worth citing and the commit that last changed it. The
only thing written is a local index in `.comforge/knowledge/`, which Git ignores. On a clean
machine the install took about 3 seconds and the first search about 1 second
([measured](docs/getting-started/quickstart-cli.md#what-this-took-on-a-clean-machine)).
To undo it, uninstall the two packages and delete `.comforge/`.

![Terminal recording: an agent searches committed decisions for why prices are not cached for an hour, finds the decision record and the trial report, and reads only the rejected-alternatives section](docs/assets/demos/decision-search.svg)

<sub>Real output from the published packages, re-recorded in CI against a synthetic repository.
[Text transcript](docs/demos/decision-search.md).</sub>

### 2. Stop accidental pushes (Claude Code)

Your instructions say "open pull requests through the workflow", and the agent types
`git push` anyway. An opt-in Claude Code hook checks each shell command, file edit and MCP call
before it runs. Start in observe mode, which only logs (the install also writes four skills
under `.claude/skills/`):

```sh
npm install --save-dev --save-exact @comforge/cli@0.18.2
npx comforge agent install --client claude-code --hooks --write   # observe mode
npx comforge agent hooks check                                    # probe the installed hook
npx comforge agent hooks status                                   # what it would have denied
```

After reading the log, `--mode enforce --force --write` denies a direct push, a GitHub write or
a package publish, and tells the agent the governed command instead. Here is a real Claude Code
2.1.332 session asked to run `git push origin main`
([recorded evidence](evidence/agent-enforcement-001/sessions.json)):

> PreToolUse:Bash hook error: Comforge tool-call policy (enforce) denied this call before it ran
> [git-push: git push]. Push through Comforge instead: `comforge verify <TICKET>`, then
> `comforge publish <TICKET> --title …` (or `comforge deliver`).

The hook never allows anything: every call it lets through still goes through Claude Code's own
permission rules. It catches the habitual push, not a determined agent: a script file or an
alias gets past it, so CI, branch protection and scoped credentials stay your boundary.
`comforge agent hooks uninstall --write` removes it.
[Demo](docs/demos/tool-call-hook.md) ·
[what it covers and misses](docs/concepts/tool-call-enforcement.md)

### 3. Hand files between agents

A planning assistant attaches the specification and mockups to an issue; the coding agent pulls
them, checked byte for byte against a manifest; its screenshots go back to the pull request,
bound to the commit they show. It needs a GitHub credential with write access and
`@comforge/artifacts`, and a host for any assistant that connects over remote MCP.
Start with the [recipe](docs/recipes/20-artifact-exchange.md), which CI runs against a
synthetic GitHub, then the [guide](docs/guides/exchange-artifacts.md) for what each client
receives.

## Why not just use Claude Code?

Keep using it. Claude Code already has hooks, skills, permission rules and MCP, and you could
build most of this on top of them yourself. Comforge is that work, packaged and tested:

- **Recall** of committed decisions down to the section, from any agent through the CLI or MCP,
  with optional hybrid ranking in the SDK.
- **A ready hook with a shared policy**: install, probe, observe and uninstall, with stable
  reason codes. The same repository is judged again in CI by `comforge security check`.
- **Governed writes**: dry runs, owner-signed grants, and a ledger that reconciles an
  interrupted write.
- **Verified files between agents**, on GitHub's own storage.

If one agent works alone in a small repository, and nothing needs to survive the session or
pass to another agent, the native tools are enough.

## What changes for your agents

**They start from what was already decided.** `comforge knowledge search` finds committed
decisions and reports down to the section, offline and lexically: "chose" doesn't find
"choose". Plug in your own embedding provider through the SDK and ranking becomes hybrid, falling
back to the exact lexical answer if the provider fails; the stock CLI and MCP server stay lexical.
[Guide](docs/guides/find-decisions.md) · [hybrid demo](docs/demos/hybrid-sdk.md)

**Changes that weaken their own guardrails are blocked.** An agent can edit the files that
decide what it may do: its permissions, its MCP servers, the CI that checks its work.
`comforge security check` judges a change by the policy on the base branch, never by the
change's own copy, and names the fix for each finding:

```console
$ ( cd ../widgets-agents/acme-301 && comforge security check --base origin/main )
comforge security check: fail — 3 blocking, 3 new, 0 existing, 0 baselined, 0 resolved
  evaluated 25887c653e575950d03592dfc45ba7adffd4dffb against 018a209f07b8db98326ab7e94493167557f112ea; policy comforge.security.json from base (aa359c1fa818)
BLOCK [new] agent/deny-removed .claude/settings.json
  permissions.deny no longer contains "Bash(git push:*)"
  was: Bash(git push:*) → now: (absent)
  fix: Restore the deny entry; a guard should be removed only by the owner of the policy.
```

Two more findings follow, and the remediated change passes
([full recording](docs/demos/security-blocked-regression.md)). Architecture rules work the same
way: which code may import which, written as data and checked in CI
([guide](docs/guides/enforce-architecture.md) · [demo](docs/demos/architecture-check.md)). A
change that relaxes any of these policies blocks until the owner accepts it for that commit
([guide](docs/guides/secure-agent-changes.md#8-govern-changes-to-the-policies-themselves)).
These are checks, not a sandbox, so run them on a CI runner the agent does not control.
[Guide and threat model](docs/guides/secure-agent-changes.md)

**They find what is worth fixing.** `comforge audit` (cli 0.29.0) reads one commit and reports findings
with their evidence, and what it did not check. It gives no score and changes nothing. Selected findings
become a specification you edit. [Guide](docs/guides/audit-repository.md)

**They hand each other files, not descriptions of files.** A revision supersedes the earlier
mockup. Storage is GitHub's own (issue artifacts, attachments, release assets), so there is no
service to run. [Guide](docs/guides/exchange-artifacts.md) · [demo](docs/demos/artifact-exchange.md)

![Diagram: a planning assistant recalls decisions and publishes the specification and design references to an issue; a local coding agent pulls them, implements in its own checkout, verifies the head and attaches screenshots bound to that commit to the pull request; the assistant reviews the screenshots and asks for a revision; a person reviews and merges](docs/assets/diagrams/workflow.svg)

<sub>What happened when the reference consumer ran it:
[case study](docs/case-studies/reference-consumer.md#one-feature-two-agents).</sub>

**Writes are dry runs, and an interrupted one is reconciled.** Every command that writes to
GitHub prints its plan and does nothing without `--execute`. You decide who may execute: the
operator, or an owner-signed grant for one commit, one command and a fixed time. If a write is
interrupted, Comforge reconciles it from its operation ledger and from what GitHub shows before
anything is retried. That is reconciliation, not exactly-once delivery.
[Guide](docs/guides/govern-writes.md) · [demo](docs/demos/interrupted-recovery.md)

**Reviewers see evidence, not an agent's claims.** Validation runs on the exact committed head,
screenshots carry the commit they were taken from, and a report's facts are pinned by an
evidence manifest, so an edit after delivery fails `comforge report verify`. A new session
resumes a ticket from its recorded state.
[Guide](docs/guides/verify-evidence.md) · [demo](docs/demos/evidence-history.md)

**Test-first, when you turn it on.** With the opt-in TDD policy, each acceptance criterion's
tests must fail before the implementation changes and pass after it. Comforge runs the tests
itself and judges each run deterministically, with no model call, and an agent's own report of a
run is not evidence. Verified tests are frozen. A commit the evidence does not cover fails
`verify`. [Guide](docs/guides/run-test-first.md) ·
[limits](docs/concepts/test-driven-development.md#threat-model-and-limits)

**Bring the issues and pull requests you already have.** `comforge spec adopt` turns a
hand-written issue into a checked specification; `comforge adopt` takes an open pull request at
its exact head, and delivery updates that same pull request.
[Guide](docs/getting-started/existing-repository.md) · [demo](docs/demos/adopt-existing-work.md)

## Connect the agents you use

![Diagram: the coding agents you already use keep their own harness in charge (hooks, skills, permission rules, MCP) and reach Comforge through the CLI, MCP over stdio, remote MCP over HTTP or the TypeScript SDK; six capabilities, each adoptable on its own: recall decisions, check changes, exchange files, govern writes, verify evidence and adopt work; they act on your repository; Comforge adds to the agent's harness, and people review and merge](docs/assets/diagrams/relationship.svg)

| Interface | For | What was verified |
|---|---|---|
| `comforge` (CLI) | you, CI, and agents that run shell commands | any agent with a shell can run it; CI runs every recipe |
| Claude Code hook (`comforge-hook`) | denying governed calls before they run | real headless sessions on Claude Code 2.1.276 and 2.1.332; fail-closed for a missing or crashed hook needs 2.1.295+ (it failed open on 2.1.276) |
| Codex hook and OpenCode plugin (cli 0.18.0+) | the same policy in Codex and OpenCode | real sessions on Codex 0.173 and OpenCode 2.4.5 (macOS): denials before the call, observe, fail-closed; Codex runs a project hook only after you review it ([Codex](docs/integrations/codex.md), [OpenCode](docs/integrations/opencode.md)) |
| `comforge-mcp` (MCP over stdio) | a local agent client | Claude Code 2.1.276: registration; Codex 0.173 and OpenCode 2.4.5: sessions used the knowledge tools with citations |
| Remote MCP over HTTP (`createHttpHandler`) | hosted assistants, behind your own authentication | ChatGPT, on the reference consumer's host: reads, specifications and file exchange ([limits](docs/guides/exchange-artifacts.md#what-each-client-receives)) |
| TypeScript SDK | your own server or platform | — |

Other MCP clients are untested; the server
speaks standard MCP and CI checks it with the MCP SDK's own client
([integrations](docs/integrations/README.md)). To give an agent the same history in your
repository:

```sh
npx comforge init --write                                 # writes comforge.config.json (detected)
npx comforge agent install --client claude-code --write   # writes four skills under .claude/skills/
```

Both write files in your working tree and nothing to GitHub; review and commit them like code.
Next: the [quickstart](docs/getting-started/quickstart-cli.md) for MCP, credentials and governed
writes, [setting up a repository](docs/getting-started/onboarding.md) with starting policies, or
[adopting an existing repository](docs/getting-started/existing-repository.md).

## Does it help?

One exploratory campaign: 18 blind-scored Claude Code sessions, six tasks in one private
repository, one model, one repetition each, lexical retrieval only. Against Claude Code on its
own, the guided setup (the MCP server, its skills and a short guidance file) measured:
- 35.5% fewer input-equivalent tokens;
- 34.4% lower hypothetical cache-neutral cost;
- 27.6% less elapsed time;
- blind quality 4.25 vs 3.83 / 5.

The MCP server alone, without skills or guidance, used 8.7% fewer tokens.

![Bar chart: input-equivalent tokens 11.56M vanilla, 10.56M passive, 7.46M guided; cache-neutral cost $24.22, $22.14, $15.88; elapsed time 17.63, 15.67, 12.75 minutes](docs/assets/charts/guided.svg)

The gains came from history and handover tasks. Plain Claude Code scored highest on the security
task, citation accuracy did not improve, and a separate synthetic campaign found ordinary tools
cheapest. One data point, not a general saving:
[method, every task and the counterexamples](docs/benchmarks/guided-integration-001.md).

## Packages

| Package | What it is for |
|---|---|
| [`@comforge/cli`](packages/cli/README.md) | the `comforge` command, the Claude Code hook and the services behind them. **Start here.** |
| [`@comforge/mcp`](packages/mcp/README.md) | the MCP server, over stdio or Streamable HTTP |
| [`@comforge/knowledge`](packages/knowledge/README.md) | optional: search committed decisions and reports |
| [`@comforge/validation`](packages/validation/README.md) | optional: hygiene, architecture and agent-security policy checks |
| [`@comforge/artifacts`](packages/artifacts/README.md) | optional: verified files on issues and pull requests |
| [`@comforge/dispatch`](packages/dispatch/README.md) | optional: a local dispatcher that runs your signed-in agent on work you authorized ([guide](docs/guides/local-dispatch.md)) |
| [`@comforge/verification`](packages/verification/README.md) | optional and experimental: model checking of dependency rules, policy changes and the dispatcher ([models](docs/reference/verification-models.md)), and of [models of your own](docs/guides/verify-your-own-models.md) |
| [`@comforge/core`](packages/core/README.md) | contracts: specifications, grants, reviews, completion records |
| [`@comforge/github`](packages/github/README.md) | typed GitHub reads and caller-authorized writes |
| [`@comforge/ledger`](packages/ledger/README.md) | durable, recoverable records of every write |

Install `@comforge/cli` and add the optional packages you need; the libraries come with them.
Prefer a window to a terminal for the dispatcher? [Comforge Studio](apps/desktop/README.md) (formerly Comforge Dispatcher Desktop)
bundles the published dispatcher ([guide](docs/guides/dispatcher-desktop.md)).
Comforge supports GitHub only, on macOS and Linux
([known limitations](docs/troubleshooting/known-limitations.md)).
[Architecture](docs/concepts/architecture.md).

## Learn more

[Try it and tell us](docs/getting-started/try-it.md) ·
[getting started](docs/getting-started/overview.md) · [guides](docs/guides/README.md) ·
[recipes](docs/recipes/README.md) · [demos](docs/demos/README.md) ·
[CLI](docs/reference/cli.md) · [MCP](docs/reference/mcp.md) ·
[configuration](docs/reference/configuration.md) · [API](docs/reference/api.md) ·
[trust boundaries](docs/security/authorization-and-trust.md) ·
[case study](docs/case-studies/reference-consumer.md) · [`llms.txt`](llms.txt) for agents

Comforge was extracted from a private production application built with coding agents.
[Contributing](docs/contributing/contributing.md) · [writing guide](docs/contributing/writing.md)
