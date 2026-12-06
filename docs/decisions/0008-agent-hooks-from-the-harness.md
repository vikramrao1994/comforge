# 0008 — Agents working here are checked by the published harness's hooks

Status: accepted.

Agents in this repository (Claude Code, Codex, OpenCode) run Comforge's tool-call hook from the
published harness in `harness/` (exact pins, its own lockfile), never from the workspace
candidate that the root `package.json` links (decision 0002).

`comforge agent install --hooks` writes hooks that run `<project>/node_modules/.bin/comforge-hook`
and refuses a project whose `@comforge/cli` is not pinned exactly. In this repository the root
dependency is `workspace:*` by design, so the installer refuses, correctly: the root executable
would be an unreleased candidate. The committed configurations are the installer's own output
(`@comforge/cli` 0.18.0) with one change, the executable path:

| File | Runs |
|---|---|
| `.claude/settings.json`, `.codex/hooks.json` | `tooling/agent-hook.sh <client>` → `harness/node_modules/.bin/comforge-hook <client> --mode enforce --fail-closed` |
| `.opencode/plugins/comforge/index.ts` | the generated plugin, importing the adapter from `harness/node_modules/@comforge/cli` |
| `.mcp.json`, `.codex/config.toml`, `opencode.json` | `harness/node_modules/.bin/comforge-mcp`, read-only knowledge toolset, offline |

`tooling/agent-hook.sh` exists because a hook command that cannot start is a non-blocking error
to the clients: measured with Claude Code 2.1.276, a missing executable let the call run. The
guard denies every checked call (exit 2) when the harness is not installed or the installed
`@comforge/cli` differs from the version `harness/package.json` pins, and names the fix. The
OpenCode plugin is fail-closed on its own (it blocks when its adapter cannot load).

## Consequences

- A fresh clone must run `bun run harness:install` before an agent can run shell commands or edit
  files. That is intended.
- Upgrading the harness (a reviewed change to `harness/package.json`) upgrades the hook policy.
- `comforge agent hooks status` does not recognize these entries as its own (their command
  differs); `tests/repository/agentHooks.test.ts` checks them instead: configuration paths,
  missing executable, version mismatch, and the deny/allow decisions.
- Hooks enforce only where a client runs them: Codex requires a trusted project and a one-time
  hook approval by the person running it; nothing here records that approval.
