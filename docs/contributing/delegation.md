# Delegation to Claude Code subagents

This repository defines two Claude Code subagents.

- **`repository-explorer`** runs on Sonnet and is read-only.
- **`bounded-implementer`** runs on Haiku and writes only inside a contract.

The primary agent's model is the owner's choice of client setting; these instructions cannot change it. The primary owns architecture, public contracts, security, policies, CI, releases, integration and acceptance.

Delegation is optional and never forced. How to apply it: skill [`contributor-delegation`](../../skills/contributor-delegation/SKILL.md). What it measured and what it does not cover: [self-governance-001](../reports/self-governance-001.md).

## Decide once per plan

Before implementation, the plan states **DIRECT** or **DELEGATE**, with the reason, the expected benefit and the package boundaries.

DIRECT is the default. It is required for security-sensitive, cross-package or coupled work, and for work whose design is still open.

The earlier measurements this design follows found the following:
- delegating small packages cost about the same as or more than doing them directly;
- a hook that nudged the agent to delegate added cost and did not cause delegation.

So there is no trigger hook.

## The roles and their guard

| Role | Model alias | May | Never |
|---|---|---|---|
| `repository-explorer` | `sonnet` | read the checkouts; run read-only commands, task routing and knowledge reads; use the read-only `comforge` and `codegraph` MCP tools | write, chain or redirect, reach the network, read credential paths, start agents |
| `bounded-implementer` | `haiku` | write the contract's allowed paths inside its worktree; run read-only commands, the default validation commands and the contract's exact commands | write protected paths, write through links, install, commit, publish, run background commands, start or message agents |

**One pure policy per role.** The policies live in [`tooling/agents/policy.ts`](../../tooling/agents/policy.ts), one decision function per role. [`tooling/agents/roleGuard.ts`](../../tooling/agents/roleGuard.ts) runs them from each agent's frontmatter `PreToolUse` hook (matcher `.*`).

**The guard only narrows.** Claude Code's permission rules still apply, and so does the published `comforge-hook` ([`tooling/agent-hook.sh`](../../tooling/agent-hook.sh)). Any deny wins, and pass-through is not authorization. On error, the guard exits 2 itself, because Claude Code before v2.1.295 ignores `onFailure: "block"`.

**Identity.** The role comes from the hook event's `agent_type`, which Claude Code sets on a subagent's calls.
- The primary session has no `agent_type`, so its calls pass through unchanged. The guard never locks out the primary.
- Built-in agents (`general-purpose`, `Explore`, `Plan`) also pass through.
- So does an agent whose identity was lost. Earlier measurements saw a resumed agent report `general-purpose`.

The defense against lost identity is procedural: foreground, fresh workers, and never `SendMessage` to a returned worker. It is not enforced; see [what this does not cover](#what-this-does-not-cover).

## Contracts and ownership

[`tooling/agents/contract.ts`](../../tooling/agents/contract.ts) is the primary's tool. It never deletes or restores a file.

| Command | Effect |
|---|---|
| `create` | validates the contract; writes it to `<git common dir>/comforge-agents/contracts/`, outside every worktree; snapshots the worktree; prints the handoff block with a digest |
| `verify` | compares the worktree with that snapshot; exits 1 with `OWNERSHIP_ESCAPE` on an escape; refuses when the contract or snapshot changed since `create` |
| `revoke` | removes the contract |

What `create` checks:
- an implementer role;
- an absolute worktree;
- repository-relative allowed writes;
- at most 24 hours;
- no forbidden command.

What `verify` catches:
- an added, modified, deleted or renamed file outside the contract (both sides of a rename are judged);
- a symbolic link;
- a protected path;
- a moved HEAD.

An implementer without a valid, unexpired contract is refused every call except its handback.

**Protected paths.** No contract can grant these:
- agent configuration, hooks, skills and routing;
- policies, baselines and the harness;
- CI, release tooling and records;
- manifests, lockfiles, deployment configuration and credentials.

The full list is `PROTECTED_WRITES` in the policy. The primary changes these paths itself, through the normal reviewed path.

## Session start

The owner can enable a `SessionStart` hook. It is [`tooling/agents/sessionStart.ts`](../../tooling/agents/sessionStart.ts), and it reports:
- whether the published harness is installed at its pin;
- the active, expired or malformed contracts.

It reads no transcript, writes nothing, never adopts a stale contract and never blocks.

It is not enabled yet. Agent settings are the owner's to change, and the published hook refuses an agent's edit of `.claude/settings.json`. The session-level entry is staged in the [report](../reports/self-governance-001.md#owner-prerequisites).

There are no `PreCompact` or `Stop` checkpoints. The lifecycle's own state (`comforge status`, `comforge context --initiative`) already carries the resume brief.

## What this does not cover

- **Calls without a guarded `agent_type`.** They are not narrowed by this guard.
- **Background dispatch.** Custom subagents default to background, and no frontmatter field forces foreground. The guard refuses a worker's background Bash, not a background dispatch.
- **Code that a permitted command runs.** `bun test` runs worker-written code. The guard is a policy over tool calls, not a sandbox. The controls are ownership verification, the primary's rerun of acceptance, and CI.
- **Hook-level failures.** A missing hook script, or a hook timeout, does not block on clients older than v2.1.295.
