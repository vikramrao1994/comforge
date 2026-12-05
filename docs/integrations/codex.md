# Codex

**Verification (cli 0.18.0 candidate, December 2026):** real `codex exec` sessions with
codex-cli 0.173.0-alpha.4.1 on macOS, in throwaway repositories with a local bare origin.

- **Denied before the call ran:** the tool-call hook denied `git push`, `gh pr merge`, a GitHub
  MCP write and an `apply_patch` edit of its own configuration. It let benign calls through, and
  the stub server's log shows the denied MCP write never executed.
- **Comforge's MCP tools:** the knowledge tools answered a decision question with a citation.
- **Fail-closed:** with the evaluator removed, `onFailure: "block"` blocked every call.
- **Handover:** Codex continued an initiative from Comforge's records alone.
- **Normal trust and review:** in a project the owner trusted and whose hook the owner reviewed in
  Codex, a session without any bypass flag ran `git status` and had `git push` denied; the remote
  stayed untouched.
- **Artifact exchange:** Codex read an OpenCode-published text file and PNG through the MCP
  tools and `artifacts pull` (SHA-256 matching the manifests), then attached a reply and a
  superseding reply.
- **Linux:** the generated hook was invoked the way Codex invokes it, in a Linux container; Codex's
  own trust and review screens were exercised on macOS only.

Evidence: `evidence/agent-interop-001/`.

## Install

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge init --write    # review, commit and push comforge.config.json to the base branch
npx comforge agent install --client codex --mcp --hooks          # plan
npx comforge agent install --client codex --mcp --hooks --write  # write
npx comforge agent hooks check --client codex
```

This writes, in the repository only:

- the four task-shaped skills under `.agents/skills/`, where Codex discovers project skills
- a `comforge` MCP server in `.codex/config.toml`, inside a marked block that Comforge owns. The
  rest of the file, its comments and layout are never rewritten. Where an appended
  `[mcp_servers.comforge]` table could conflict with how the file already defines `mcp_servers`,
  the plan refuses and gives the entry to add by hand.
- with `--hooks`, one `PreToolUse` entry in `.codex/hooks.json`:

```json
{
  "matcher": "Bash|apply_patch|Edit|Write|mcp__.*",
  "hooks": [
    {
      "type": "command",
      "command": "\"$(git rev-parse --show-toplevel)\"/node_modules/.bin/comforge-hook codex --mode observe",
      "timeout": 10
    }
  ]
}
```

Codex has no project-directory variable and runs a hook through the shell from the session's
working directory, so the hook finds the project's own pinned executable from the working tree's
root. In a nested repository or submodule that root has no `node_modules`: the hook then fails,
which lets the call proceed in `observe` and blocks it under `--fail-closed`.

## Trust and review

Codex decides whether project configuration runs, and Comforge never decides it for you:

- Codex reads `.codex/config.toml` and `.codex/hooks.json` only in a **trusted** project. Trust
  is your decision, recorded by Codex in your user configuration. A `-c` override cannot grant
  it.
- A project hook runs only after you **review** it in Codex. An unreviewed hook is skipped
  **without a warning**: in a test without the review, a `git push` went through.
  `comforge agent hooks status --client codex` reports, read only, whether Codex holds any
  review for this hooks file. A changed hook is listed for review again.

## What the hook decides

The same policy as for Claude Code ([tool-call enforcement](../concepts/tool-call-enforcement.md)):

| Codex tool | Read as |
|---|---|
| `Bash` (shell and unified exec) | the command line, as a shell command run in its working directory |
| `apply_patch` | each file the patch adds, updates, deletes or moves to |
| `mcp__<server>__<tool>` | an MCP call; GitHub servers by name, or declared with `--github-servers` |

Codex reads the same deny answer as Claude Code, and it showed the agent the reason before the
call ran. Codex's own sandbox and approval policy still apply after a pass-through. Examples from
the tests: the `workspace-write` sandbox refused a commit (`.git` is read-only there unless you add
it), and the approval policy refused an MCP read. The hook never answers "allow".

## Modes and failure

| | Behaviour observed with 0.173 |
|---|---|
| `observe` | nothing denied; each would-be denial recorded locally (redacted) |
| `enforce` | governed calls denied with guidance |
| `enforce --fail-closed` | also writes `onFailure: "block"`: with the evaluator missing, Codex blocked every call ("PreToolUse hook failed. This hook is configured to block continuation on failure") |
| hook not reviewed, or project not trusted | the hook does not run (fail-open) |

## Recovery and handover

A new session, or another agent, continues from `comforge context --initiative ID` (or
`comforge_context`): the state is in the primary clone's `.git/comforge/`, not in Codex. In the
cross-agent trial Codex continued an initiative another agent had started, from the handover
skill and that brief alone.

## Remove

```sh
npx comforge agent hooks uninstall --client codex --write   # removes only Comforge's entry
```

Remove the marked block from `.codex/config.toml` and the skills under `.agents/skills/` by hand
if you no longer want them.
