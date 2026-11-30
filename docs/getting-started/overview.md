# Overview

**Comforge** is an engineering control plane for AI coding agents: persistent engineering
knowledge, governed execution and verifiable outcomes for agent work in a GitHub repository. It is
deterministic and agent-agnostic. Code, not prompts, decides every permission and every write.

| | What it does | Where to look |
|---|---|---|
| **Govern** | Work starts from a published specification whose digest is checked. Every GitHub write is a dry run until `--execute`, and is allowed by the operator or by an owner-signed, scoped grant. MCP profiles limit what a client can call. | [authorization and trust](../security/authorization-and-trust.md), [recipe 5](../recipes/05-owner-grants.md) |
| **Coordinate** | Each ticket gets an isolated checkout on its own branch. State lives in the repository, not in an agent's memory, so parallel agents never share a tree and another session or agent continues from durable state. | [recipe 3](../recipes/03-parallel-initiatives.md), [recipe 4](../recipes/04-interrupted-handover-and-recovery.md) |
| **Verify** | Your validation commands run on the exact committed head. A completion record is checked against the specification and read back. Reports carry machine-generated facts and an evidence manifest. Installed packages are verified against a lock record. | [recipe 1](../recipes/01-first-governed-initiative.md), [recipe 13](../recipes/13-evidence-report.md), [recipe 14](../recipes/14-consumer-verify-and-update.md) |
| **Remember** | Committed decisions, reports and architecture notes are indexed with explicit freshness and provenance. Retrieval is lexical by default, optionally hybrid with an embedder you supply. Only committed text at the indexed head counts as citable evidence. | [engineering knowledge](../concepts/engineering-knowledge.md), [recipe 12](../recipes/12-knowledge-retrieval.md) |

## The lifecycle

([tested walk-through](../recipes/01-first-governed-initiative.md))

1. A person publishes a **specification**: an issue whose body carries a digest marker.
2. An agent **starts** an initiative from it. The CLI verifies the specification and creates an
   isolated checkout on its own branch.
3. The agent works and **verifies**. The repository's own validation commands run on the clean,
   committed head, and the result is recorded against that exact commit.
4. The agent **delivers**. The validated head is pushed, one pull request is created or updated,
   and one completion record is published and read back.
5. Reviewers publish **advisory reviews** bound to the reviewed head. People review and merge.
6. After the merge, **cleanup** removes the checkout.

Every write is in a ledger, so an interrupted write is **recovered** instead of repeated.

## What it is not

- **Not a sandbox.** Validation runs the candidate's code as the operator. Isolation from
  untrusted code is the host's job (see [known limitations](../troubleshooting/known-limitations.md)).
- **Not an approval system.** It never merges, approves or deploys. Advisory reviews are comments,
  never native GitHub approvals.
- **Not an agent or a model.** It works with any agent client through the CLI or MCP.
- **Not a token-compression product.** Compact and summary output options exist and their
  component-level effects are measured, but no end-to-end saving is claimed
  ([benchmarks](../benchmarks/README.md)).
- **No exactly-once guarantee.** Uncertain writes are reconciled from what GitHub shows.

## When to use it, and when not

| Use Comforge when | Look elsewhere when |
|---|---|
| agents open pull requests in a GitHub repository and each change must tie to a published specification, an exact validated commit and an auditable record | you need isolation from untrusted code (use containers or VMs; Comforge runs your validation as you) |
| several agents, sessions or people hand work over and must not duplicate writes | you want an agent framework that plans and writes code (Comforge governs the lifecycle around it) |
| agents should find and cite prior decisions before changing code | your forge is not GitHub (github.com or GitHub Enterprise) |
| you want owner-signed authorization of agent writes, or an explicit operator mode | you are on Windows (refused; use WSL) |
| you need one lifecycle from the CLI, MCP and your own server alike | |

## Interfaces and packages

Applications install [`@comforge/cli`](../../packages/cli/README.md) and
[`@comforge/mcp`](../../packages/mcp/README.md), plus
[`@comforge/knowledge`](../../packages/knowledge/README.md) for retrieval. The three libraries
they are built on, `@comforge/core`, `@comforge/github` and `@comforge/ledger`, come with them;
see [architecture](../concepts/architecture.md). All six run on Node.js ≥ 22.18 and Bun ≥ 1.4, on
macOS and Linux.

A reference consumer runs Comforge in production as an ordinary npm dependency, verified with
`comforge consumer verify`. You do not need it to understand, install or contribute to Comforge.
