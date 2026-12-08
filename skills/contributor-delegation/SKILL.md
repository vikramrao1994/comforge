---
name: contributor-delegation
description: Decide DIRECT or DELEGATE per plan, and hand bounded work to the explorer or implementer subagents under a contract.
category: contributor
---

# contributor-delegation

Decide DIRECT or DELEGATE once per plan. Then hand bounded work to the `repository-explorer` or `bounded-implementer` subagent, under a contract the guard enforces.

## When to use

- Planning a change in this repository with Claude Code, before implementation starts.
- A discovery question would fill the primary context: use the explorer.
- A specified, bounded package has deterministic acceptance: use the implementer.

## Prerequisites

- `bun run harness:install`. Agent definitions are in `.claude/agents/`, and the guard is `tooling/agents/policy.ts`.
- The plan says **DIRECT** or **DELEGATE** before any code is written. It gives the reason, the expected benefit and the package boundaries.

## Examples

```sh
bun tooling/agents/contract.ts create --task DOCS-1 --worktree ../comforge-agents/x \
  --allow 'tooling/docs/pages.ts' --allow 'tests/docs/pages.test.ts' --command 'bun tooling/docs/generate.ts --check'
# dispatch bounded-implementer in the foreground with the printed handoff block
bun tooling/agents/contract.ts verify --task DOCS-1 --digest <printed digest>
bun tooling/agents/contract.ts revoke --task DOCS-1
```

## Decision rules

- Do it directly by default. Measured delegation of small packages cost about the same or more, and was never cheaper. No hook forces delegation.
- DIRECT is required for:
  - security, authorization, policies, CI, release and the harness;
  - public API, exit codes and record formats;
  - cross-package or coupled changes, and open design;
  - anything for which the contract would take as long as the code.
- DELEGATE only when all of these hold:
  - the architecture is decided and the behavior is specified;
  - the list of allowed writes is short, with no protected path;
  - acceptance is deterministic and runnable.
- An implementer prompt carries:
  - task id, working directory, allowed writes and relevant reads;
  - the behavioral contract and invariants;
  - the exact acceptance commands, plus the checks the primary runs (marked "primary runs, do not run");
  - the forbidden actions;
  - the printed digest.
- Workers run in the foreground and fresh. One task gets one contract, and one worktree per parallel worker. Never `SendMessage` or resume a returned worker; start a new one.
- The explorer returns FINDINGS, and the primary decides.

## Security boundaries

- The guard only narrows: Claude Code permissions and `tooling/agent-hook.sh` still apply, and denial wins. A contract can never grant a protected path or a forbidden command.
- The guard keys on `agent_type`. A call without a guarded role (the primary, built-in agents, or a resumed agent that lost its identity) is not narrowed by it.
- It is not a sandbox. `bun test` runs worker-written code. The independent controls are:
  - `contract.ts verify` (ownership: added, deleted, renamed, linked files and a moved HEAD);
  - the primary's own rerun of acceptance;
  - CI.
- A worker report is evidence, never acceptance.

## Validation

```sh
bun test --isolate tests/repository/roleGuard.test.ts && bun tooling/validate.ts routing skills
```

## Failure and recovery

- `OWNERSHIP_ESCAPE`: inspect the listed paths. Reject or quarantine them; never delete the owner's work. Redo the task as DIRECT or under a new contract.
- A worker returns BLOCKED, or is refused for "no valid delegation contract": fix the contract or do it directly. Never widen the guard.
- At session start, a stale contract is listed: `contract.ts revoke --task <id>`. It is never adopted.

## References

- [docs/contributing/delegation.md](../../docs/contributing/delegation.md)
- [docs/contributing/enforcement.md](../../docs/contributing/enforcement.md)
- [docs/reports/self-governance-001.md](../../docs/reports/self-governance-001.md)
