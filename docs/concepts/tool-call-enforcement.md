# Tool-call enforcement

**Status:** Claude Code published in `@comforge/cli` 0.29.0 (`comforge agent install --hooks`,
`comforge-hook`); Codex and OpenCode from cli 0.18.0 (`--client codex|opencode`).

Instructions tell an agent to publish through Comforge. They do not stop the agent from typing
`git push` or `gh pr create` in its shell. Comforge's own authorization governs Comforge's
writes, not the shell beside it. The tool-call hook closes the common accidental path: an opt-in
hook that looks at each shell command, file edit and MCP tool call **before it runs** and denies
the governed ones, with guidance to the Comforge command that does the same work. One policy
serves three clients through thin adapters:

| Client | Where the hook lives | How it runs |
|---|---|---|
| Claude Code | `PreToolUse` entry in `.claude/settings.json` | `comforge-hook claude-code`, one process per call |
| Codex | `PreToolUse` entry in `.codex/hooks.json` ([guide](../integrations/codex.md)) | `comforge-hook codex`, one process per call |
| OpenCode 2 | generated plugin `.opencode/plugins/comforge/index.ts` ([guide](../integrations/opencode.md)) | the `@comforge/cli/hooks/opencode` adapter, in OpenCode's process |

It complements the native harness. It does not replace a client's permission rules, sandbox or
trust decisions, CI or restricted credentials, and it never grants anything.

## What it decides

Every call gets one of two answers:

- **pass-through**: exit 0, no output. The call continues to Claude Code's own permission checks
  unchanged. The hook never answers `allow`, so it cannot widen what the native rules permit.
- **deny** (enforce mode only): Claude Code's structured `permissionDecision: "deny"` with a
  reason. The agent sees it before the tool runs.

| Class | Codes | What the agent is told |
|---|---|---|
| redirect | `git-push`, `github-pr-write`, `github-comment`, `github-issue-create`, `github-api-write` | the Comforge command (`publish`, `deliver`, `complete`, `spec publish`, `review publish`), plan first |
| prohibited | `git-force-push`, `remote-ref-delete`, `github-merge`, `github-review`, `github-close`, `github-release`, `github-admin`, `github-write`, `package-publish`, `credential-exposure`, `hook-config-write`, `dispatch-control` (steering `comforge dispatch`: `authorize`, `run`, `watch`, `resume`, `pause`, `cancel`, `retry`, `recover`, `enqueue`, `scan --record`) | an owner action; ask the owner (no Comforge command is invented for it) |
| opaque | `opaque-governed` | the command hides a Git or GitHub operation from the check; run it plainly or use Comforge |
| test-driven ([TDD policy](test-driven-development.md#where-it-is-enforced)) | `tdd-implementation-before-red`, `tdd-protected-test-write`, `tdd-phase-transition-denied` (redirect); `tdd-policy-write` (prohibited); `tdd-state-unavailable` (opaque) | the cycle's next step (`comforge tdd red`, `tdd reset`); applies only in a checkout whose initiative runs a TDD policy |

Codes are stable: a code is never renamed or reused. The policy is versioned as
`comforge-tool-policy/v1` and ships inside `@comforge/cli`. It is not configurable, so nothing in
the repository or the event can loosen it. The one input beyond the hook's arguments is an
initiative's pinned TDD policy (cli 0.19.0+): the hook reads it from Comforge's state in the
primary checkout's Git directory, never from the working tree. It can only add denials, and
writes to that state, to the checkout's `.git` and to the configuration are themselves denied.

Local work is not touched. Status, diff, log, commits, tests, builds, `git push --dry-run`,
`npm publish --dry-run`, reads of the settings file and every `comforge` lifecycle command pass
through. Comforge's own `publish` pushes from its own process, not through the agent's shell, so
the hook does not see it and needs no allowlist.

## Modes

| Mode | Behaviour |
|---|---|
| `off` | the hook runs and decides nothing |
| `observe` (default) | never denies. It records each decision in the repository's Git directory (`.git/comforge/hook-decisions.jsonl`) as rule, tool and a 16-hex hash and length of the call, never the call's text. Nothing is sent anywhere. The file rotates once past 1 MiB. |
| `enforce` | denies what it recognises; records denials the same way |
| `enforce --fail-closed` | also blocks a call the hook could not check (a malformed event, an internal error), and adds `onFailure: "block"` so Claude Code blocks the call when the hook times out, crashes or is missing |

The mode comes only from the hook command's own arguments, which the settings file fixes. The
event, the environment and the repository cannot change it.

## Setup

```sh
npm install --save-dev --save-exact @comforge/cli@0.18.2
npx comforge agent install --client claude-code --hooks                       # plan, observe
npx comforge agent install --client claude-code --hooks --write               # write
npx comforge agent hooks check                                                # probe the evaluator
npx comforge agent hooks status                                               # entry, mode, decisions
npx comforge agent install --client claude-code --hooks --mode enforce --fail-closed --force --write
```

`--hooks` writes one `PreToolUse` entry (matcher `Bash|Write|Edit|MultiEdit|NotebookEdit|mcp__.*`)
to `.claude/settings.json`, or to `.claude/settings.local.json` with `--scope local`:

```json
{
  "matcher": "Bash|Write|Edit|MultiEdit|NotebookEdit|mcp__.*",
  "hooks": [
    {
      "type": "command",
      "command": "\"$CLAUDE_PROJECT_DIR\"/node_modules/.bin/comforge-hook claude-code --mode enforce --fail-closed",
      "timeout": 10,
      "onFailure": "block"
    }
  ]
}
```

- **Trusted evaluator.** The command is the project's own installed `comforge-hook`. Install
  refuses unless `@comforge/cli` is pinned to an exact version, installed at that version, and
  passes `comforge consumer verify` when the project keeps a consumer record. It never uses
  `npx` and never downloads anything.
- **Ownership.** Only an entry whose command is exactly that canonical string is Comforge's.
  Every other key, matcher and hook is preserved. A user's own hook that merely mentions
  `comforge-hook` is left alone.
- **Lifecycle.** Install plans first. It is idempotent (`unchanged` on a rerun), refuses a
  malformed settings file and leaves it untouched, and needs `--force` to change its own entry.
  It writes atomically (temporary file and rename, through a symlink to its target).
  `comforge agent hooks uninstall [--scope] --write` removes only Comforge's entry and drops a
  `hooks` key it emptied.
- **Rollback.** Uninstall, or reinstall with `--mode observe --force`. Native permissions and
  other hooks are never changed, so there is nothing else to restore.

Review and commit the settings file like code. A project hook runs on every matching call with
the agent's access.

## Coverage

The shell check is a bounded, quote-aware splitter, not a shell. It follows `;`, `&&`, `||`,
`|`, `&`, newlines, subshells, `{ … }`, `if/for/while`, `$(…)`, backticks, process substitution,
here-documents, here-strings and line continuations. It follows `sh|bash|zsh -c`, `eval`, shells
reading a here-document, and the wrappers `env`, `command`, `exec`, `nohup`, `time`, `timeout`,
`nice`, `sudo`, `xargs`, `find -exec`, `npx`/`bunx`, `pnpm exec|dlx`, `yarn dlx` and `bun x`. It
reads `git` global options (`-C`, `-c`, `--git-dir`, …), `gh` flag placement (`-R`), the
`gh api` method and data flags (including GraphQL mutations), and `curl`/`wget` writes to
`api.github.com`. Inline interpreter code (`python -c`, `node -e`, a script on stdin) is not
parsed: it is denied as `opaque-governed` only when its text names a governed operation.

MCP tools are judged by name on servers whose name contains `github` or `octokit`, or is `gh`,
and on servers the owner declares with `--github-servers` (cli 0.18.0). Read verbs pass, write
verbs are denied, and a GitHub tool whose name says neither is denied as unclassified. A server
declared with `--other-servers` is never judged as GitHub. On a server of unknown identity only
a pull request write (`create_pull_request`, `merge_pr`, …) is denied, as
`mcp-unidentified-write`, so unrelated servers keep working. Comforge's own MCP tools pass to
its own authorization.

Edits of every client's hook configuration are denied as `hook-config-write`:

- Claude Code: `.claude/settings.json` and `settings.local.json`
- Codex: `.codex/hooks.json` and `.codex/config.toml`
- OpenCode: `opencode.json(c)`, `.opencode/opencode.json(c)` and Comforge's plugin directory

The covered paths:

- **file tools:** Write, Edit, MultiEdit, Codex `apply_patch` and OpenCode `edit`, `write` and
  `patch`
- **shell writes:** redirection, `sed -i`, `mv`, `cp` onto, `rm` (including the whole directory),
  `git checkout/restore`, and `apply_patch` run as a shell command
- **Comforge's own command:** `comforge agent hooks … --write`

Paths are normalized (`./`, `//`, `..`) and matched case-insensitively. A shell command whose
working directory is inside one of these directories is read as if it ran with `cd DIR &&`.
Claude Code reloads settings during a session; this pre-call denial is what keeps the hook in
place for the rest of the session.

## Threat model

**In scope: accidental bypass by a cooperating agent.** The agent reaches for `git push`,
`gh pr create` or a GitHub MCP write out of habit, perhaps inside a compound command, a wrapper
or `bash -c`. The hook stops it before the call runs and tells it the governed way.

**Out of scope: a malicious agent.** An agent with an arbitrary shell, network access and a
credential can always find another path. These are residual bypasses the hook does not close:

- a script file (`./push.sh`), a Makefile target or a package script (`npm run publish`)
- shell or Git aliases and functions, and a command held in a variable without a governed word nearby
- other network clients and languages that do not name the operation in their text
- a GitHub MCP server under an unrelated name that is not declared, writing anything but pull
  requests, and non-GitHub MCP servers that write to GitHub
- editing `node_modules/.bin/comforge-hook` or the installed adapter itself, or configuration in
  another scope (user, system, managed)
- `--dangerously-skip-permissions`, `disableAllHooks`, or a managed `allowManagedHooksOnly`
- Codex: an untrusted project or an unreviewed hook (Codex does not run it), Codex's own hooks
  feature switched off in user configuration, and hosted tools no hook sees
- OpenCode: a user-level plugin or configuration loaded outside the repository, and OpenCode 1

**Independent controls remain the boundary.** These are restricted credentials (the agent's
token cannot push to protected branches or merge), branch protection and rulesets, CI, and
Comforge's own authorization of its writes.

### Pre-call denial vs later detection

| Path | Prevents the call | Detects later |
|---|---|---|
| Hook, enforce, recognised call | yes, before it runs | |
| Hook, observe | no | yes: local decision log |
| Hook, a timeout or crash or missing executable, without `--fail-closed` | no (the host continues) | the host shows the hook error |
| Hook, `--fail-closed`, on Claude Code that honours `onFailure` | yes (blocked) | |
| Settings edit inside a session with enforce | yes (`hook-config-write`) | |
| Settings change committed to the repository | no | yes: `comforge security check` reports `hook-removed`, `hooks-disabled` and `mode-widened` against the trusted base ([agent security](agent-security.md)) |
| A residual bypass above | no | only CI, credentials and branch protection |

## Host behaviour, verified

Verified in real headless sessions on isolated repositories with a local bare remote, with a
synthetic GitHub where one was needed. Evidence: `evidence/agent-enforcement-001/` (Claude Code)
and `evidence/agent-interop-001/` (Codex, OpenCode, and the Claude Code regression check).

| Behaviour | Claude Code 2.1.276 | Claude Code 2.1.332 | Codex 0.173 | OpenCode 2.4.5 |
|---|---|---|---|---|
| Denial blocks the call before it runs; the agent sees the reason | yes | yes | yes | yes |
| A native allow does not override the denial | yes (`--allowedTools`) | yes | not tested | not tested |
| Missing evaluator blocks under `--fail-closed` | **no**: the call ran | yes | yes (`onFailure`) | yes (plugin registers first) |
| Native denials still apply after a pass-through | yes | yes | yes: sandbox, approval policy | yes: permissions |
| The hook runs without a user decision | yes (project settings) | yes | **no**: trusted project and a reviewed hook | yes: plugins load at startup |

`--fail-closed` is therefore real only on Claude Code 2.1.295 or later (the documented
introduction of `onFailure`). On earlier versions it still blocks events the evaluator itself
cannot check, but not a missing or crashed evaluator. `agent hooks status` warns about enforce
without `--fail-closed`. Not verified: behaviour under `bypassPermissions` and Codex's
`--yolo`.

## Cost

Each matched call starts one Node process. Measured on an Apple M2 Pro with Node 26.3, over 60
warm runs each:

| | p50 | p95 |
|---|---|---|
| `node --version` (process floor) | 19.6 ms | 20.6 ms |
| packed `dist/hook.js`, pass | 65.5 ms | 68.4 ms |
| packed `dist/hook.js`, deny | 69.2 ms | 79.5 ms |
| the full `comforge` CLI doing the same (not used) | 196.2 ms | 199.7 ms |
| the decision itself, in process | < 0.1 ms | 0.2 ms |

The hook is a separate executable that loads only the policy, which is why it is 3× cheaper than
the CLI. What remains is Node's own script start-up. The first run was no slower than the warm
runs (64.1 ms).

An in-process adapter avoids that start-up: the OpenCode adapter loads once (about 70 ms) and
then decides a call in about 0.02 ms. Codex's command hook costs the same as Claude Code's
(about 78 ms p50, about 53 MiB peak RSS per call).

## Configuration changes

A hook a session cannot edit can still be changed in a commit. `comforge security check`
(`@comforge/validation`) compares every client's agent configuration with the trusted base.
It reports:

- hooks and plugins added, removed or with changed handling (`hook-changed`: `onFailure`,
  timeout)
- hooks switched off (`disableAllHooks`, Codex `features.hooks = false`)
- a sandbox or approval policy widened (Codex `sandbox_mode`, `approval_policy`, including
  profiles)
- broad allow rules and removed deny rules (OpenCode `permissions`, `policies`)
- new MCP servers and endpoints

The checker reads Codex's TOML with a strict reader: a file it cannot read exactly is reported,
never passed ([agent security](agent-security.md)).
