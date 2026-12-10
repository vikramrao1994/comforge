# Overview

Comforge is a set of npm packages that sit next to the coding agents you already use. It gives
them your repository's recorded decisions, checks their changes against rules they can't edit,
lets them hand each other files you can verify, and puts their GitHub writes behind a lifecycle
you control. It has no model and writes no code.

| You want | Comforge gives you | Start here |
|---|---|---|
| an agent that knows why the code looks the way it does | search over committed decisions and reports, with the section to cite | [find past decisions](../guides/find-decisions.md) |
| rules an agent can't quietly break | architecture and hygiene policy as data, checked in hooks and CI | [enforce architecture](../guides/enforce-architecture.md) |
| to stop an agent pushing or opening pull requests around your workflow | an opt-in Claude Code hook that denies those calls before they run, observe mode first; it never grants anything | [tool-call enforcement](../concepts/tool-call-enforcement.md) |
| an agent that proves its tests failed before it wrote the code | an opt-in test-first policy: Comforge runs your tests itself, freezes them once they fail for the right reason, and refuses delivery the evidence does not cover (cli 0.19.0 candidate) | [run an initiative test-first](../guides/run-test-first.md) |
| to catch an agent weakening its own guardrails | a security check of permissions, MCP servers, CI and secrets, judged by the base branch's policy | [secure agent changes](../guides/secure-agent-changes.md) |
| agents that hand each other real files | specifications, mockups and screenshots on issues and pull requests, verified on read | [exchange files](../guides/exchange-artifacts.md) |
| to keep the issues and pull requests you have | adoption of both, in place | [existing repository](existing-repository.md) |
| agent writes you can stop, scope and recover | dry runs, operator or owner-signed authorization, a write ledger | [govern agent writes](../guides/govern-writes.md) |
| work you can check and resume later | validation of the exact commit, verifiable reports, recorded state | [verify evidence](../guides/verify-evidence.md) |

Comforge keeps your agent's own hooks, skills and permission rules in charge; it adds to them.
You can start with any row. Most people start with the first: it is read-only and needs two
packages, no configuration and no GitHub credential. Policy and security checks add
`@comforge/validation`; file exchange adds `@comforge/artifacts` and a credential; governed
writes need a committed configuration, an authorization mode and a credential. To try one
part and send feedback, see [try it and tell us](try-it.md).

## The lifecycle, if you use it

![Diagram: spec publish, start, the agent works, verify, deliver; people review and merge; cleanup. An interrupted run exits 4, recover settles each recorded write from GitHub, and the same command is rerun](../assets/diagrams/lifecycle.svg)

1. A person publishes a **specification**: an issue whose body carries a digest. Or adopts an
   existing issue as one.
2. An agent **starts** a ticket from it, in its own checkout and branch.
3. The agent works, then **verifies**: your validation commands run on the committed head.
4. The agent **delivers**: one pull request, created or updated, and one completion record.
5. People review and merge. **Cleanup** removes the checkout.

Every write is recorded first, so an interrupted one is **recovered**, not repeated
([recipe 1](../recipes/01-first-governed-initiative.md)).

## What it isn't

- **Not a coding agent.** It plans nothing and runs no model.
- **Not a code index.** For where code is and what it does, your agent's own search and code
  graph are faster and current. Comforge indexes committed documents only.
- **Not a sandbox.** Validation runs your code as you, and the security check judges changes; it
  cannot stop an agent that never runs it. Isolation is the host's job.
- **Not an approval system.** It never merges, approves or deploys; its reviews are comments.
- **Not a token-saving product.** One live campaign on one repository measured lower resource
  use with the guided setup; a synthetic one found ordinary tools cheapest
  ([benchmarks](../benchmarks/README.md)).
- **Not exactly-once.** Uncertain writes are reconciled with what GitHub shows.

## When it doesn't fit

- Your forge isn't GitHub (github.com or GitHub Enterprise).
- You're on Windows (use WSL).
- You need to contain untrusted code: use containers or VMs.
- You want something that plans and writes code: that's your agent's job.

These describe scope; no other tool was run on the same workloads. The full list:
[known limitations](../troubleshooting/known-limitations.md).

## Packages

Applications install [`@comforge/cli`](../../packages/cli/README.md), and add
[`@comforge/mcp`](../../packages/mcp/README.md),
[`@comforge/knowledge`](../../packages/knowledge/README.md),
[`@comforge/validation`](../../packages/validation/README.md) or
[`@comforge/artifacts`](../../packages/artifacts/README.md) as needed. The libraries
`@comforge/core`, `@comforge/github` and `@comforge/ledger` come with them
([architecture](../concepts/architecture.md)). All of them run on Node.js 22.18+ and Bun 1.4+,
on macOS and Linux.

A reference consumer, the private application Comforge was extracted from, runs it in production
as an ordinary npm dependency ([case study](../case-studies/reference-consumer.md)).
