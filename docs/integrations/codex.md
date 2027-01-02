<a id="codex"></a>

# Set up Codex with Comforge

Give Codex your repository's committed decisions through task skills and a read-only MCP
server, then a tool-call hook that denies direct pushes, merges and GitHub writes before they
run. Codex runs any of it only in a project you trust, and the hook only after you review it.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge agent install --client codex --mcp --toolset knowledge   # a plan: writes nothing
```

## Before you begin

- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later.
- **Packages:** `@comforge/cli` 0.18.2, `@comforge/mcp` 0.12.2 and `@comforge/knowledge` 0.1.2
  (the output on this page comes from those versions).
- **Repository:** `comforge.config.json` committed and pushed to the base branch. The server
  reads it from the last fetched `origin/<base>`, never from the working tree. Create it with
  `npx comforge init`, read the plan, then rerun with `--write`.
- **Writes:** step 2 writes `.agents/skills/` and `.codex/config.toml`; step 4 writes
  `.codex/hooks.json`. All in the repository, nothing without `--write`. The knowledge tools
  read only the local repository and need no credential.
- **What was verified with Codex** (cli 0.18.0 candidate, December 2026): real `codex exec`
  sessions with codex-cli 0.173.0-alpha.4.1 on macOS, in throwaway repositories with a local bare
  origin.
  - **Denied before the call ran:** the hook denied `git push`, `gh pr merge`, a GitHub MCP
    write and an `apply_patch` edit of its own configuration. It let benign calls through, and
    the stub server's log shows the denied MCP write never executed.
  - **Comforge's MCP tools:** the knowledge tools answered a decision question with a citation.
  - **Fail-closed:** with the evaluator removed, `onFailure: "block"` blocked every call.
  - **Handover:** Codex continued an initiative from Comforge's records alone.
  - **Normal trust and review:** in a project the owner trusted and whose hook the owner
    reviewed in Codex, a session without any bypass flag ran `git status` and had `git push`
    denied; the remote stayed untouched.
  - **Artifact exchange:** Codex read an OpenCode-published text file and PNG through the MCP
    tools and `artifacts pull` (SHA-256 matching the manifests), then attached a reply and a
    superseding reply.
  - **Linux:** the generated hook was invoked the way Codex invokes it, in a Linux container;
    Codex's own trust and review screens were exercised on macOS only. Windows is untested.
  - Codex 0.173 is an alpha build; the stable line before it (0.144) had the same hook fields
    but was not run in a session.

<a id="install"></a>

## 1. Install the packages

Install at exact versions: the server and the hook run the project's own pinned executables
from `node_modules/.bin`, never `npx` or a download.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
```

## 2. Write the skills and the read-only server

Read the plan, then write it. `--toolset knowledge` limits the server to capabilities and the
three knowledge reads:

```sh
npx comforge agent install --client codex --mcp --toolset knowledge
```

```text [output]
comforge agent
  schema: comforge-agent-install/v1
  client: codex
  written: false
  files: [{"path":".agents/skills/comforge-history/SKILL.md","action":"create","bytes":1036},{"path":".agents/skills/comforge-handover/SKILL.md","action":"create","bytes":2304},{"path":".agents/skills/comforge-task-routing/SKILL.md","action":"create","bytes":804},{"path":".agents/skills/comforge-delivery/SKILL.md","action":"create","bytes":1545}]
  mcp: {"path":".codex/config.toml","action":"create","server":{"command":"sh","args":["-c","exec \"$(git rev-parse --show-toplevel)\"/node_modules/.bin/comforge-mcp --repository \"$(git rev-parse --show-toplevel)\" --profile read-only --compact-discovery --toolset knowledge"]}, …}
  startupChars: {"skillListing":707,"note":"Codex lists each skill's name and description (within its skill-listing budget) and loads a body only when it is used"}
  next: ["rerun with --write to create the files"]
```

```sh
npx comforge agent install --client codex --mcp --toolset knowledge --write
git status --short -uall
```

```text [output]
?? .agents/skills/comforge-delivery/SKILL.md
?? .agents/skills/comforge-handover/SKILL.md
?? .agents/skills/comforge-history/SKILL.md
?? .agents/skills/comforge-task-routing/SKILL.md
?? .codex/config.toml
```

The skills go under `.agents/skills/`, where Codex discovers project skills. The server goes in
a marked block of `.codex/config.toml` that Comforge owns; the rest of the file, its comments
and layout are never rewritten:

```toml [.codex/config.toml]
# comforge:mcp:begin — written by `comforge agent install --client codex --mcp`; Comforge owns this block
[mcp_servers.comforge]
command = "sh"
args = ["-c", "exec \"$(git rev-parse --show-toplevel)\"/node_modules/.bin/comforge-mcp --repository \"$(git rev-parse --show-toplevel)\" --profile read-only --compact-discovery --toolset knowledge"]
# comforge:mcp:end
```

Where an appended `[mcp_servers.comforge]` table could conflict with how the file already
defines `mcp_servers`, the plan refuses and gives the entry to add by hand. Review the files like
code and commit them.

<a id="trust-and-review"></a>


Codex's `workspace-write` sandbox protects `.git`, `.agents` and `.codex`. An agent inside Codex can therefore plan
the setup, and cannot write its own skills. From cli 0.32.0 the plan says so before anything is written
(`assisted-required`) and prints one command. You run it in your own terminal, or write the plan in Studio, and
Codex goes on from there: [when your agent cannot write the files](../getting-started/onboarding.md#when-your-agent-cannot-write-the-files).
Keep the sandbox as it is; Comforge never asks for a wider one. The assurance path writes no agent files and works
inside it.

## 3. Trust the project in Codex

Codex reads `.codex/config.toml` and `.codex/hooks.json` only in a **trusted** project. Trust is
your decision, recorded by Codex in your user configuration; Comforge never records it, and a
`-c` override cannot grant it. Start `codex` in the repository and trust it; then
`codex mcp list` shows `comforge`.

<a id="what-the-hook-decides"></a>

## 4. Add the tool-call hook in observe mode

Observe mode denies nothing; it records each would-be denial locally (redacted). Plan first:

```sh
npx comforge agent install --client codex --hooks
```

```text [output]
  hooks: {"client":"codex","path":".codex/hooks.json","scope":"project","action":"create","mode":"observe","failClosed":false, …,"entry":{"matcher":"Bash|apply_patch|Edit|Write|mcp__.*","hooks":[{"type":"command","command":"\"$(git rev-parse --show-toplevel)\"/node_modules/.bin/comforge-hook codex --mode observe","timeout":10}]},"executable":{"command":"node_modules/.bin/comforge-hook","version":"0.18.2","verifiedBy":"installed-version"}, …,"activation":["Codex runs a project hook only in a trusted project and after you review it: start `codex` in the repository and approve the comforge-hook entry when Codex lists hooks to review (until then Codex skips it without a warning). Comforge never records that approval for you."], …}
```

Then write it and probe the evaluator:

```sh
npx comforge agent install --client codex --hooks --write
npx comforge agent hooks check --client codex
```

This adds one `PreToolUse` entry to `.codex/hooks.json`, the `entry` shown in the plan. Codex has
no project-directory variable and runs a hook through the shell from the session's working
directory, so the hook finds the project's pinned executable from the working tree's root. It
uses the same policy as for Claude Code ([tool-call enforcement](../concepts/tool-call-enforcement.md)):

| Codex tool | Read as |
|---|---|
| `Bash` (shell and unified exec) | the command line, as a shell command run in its working directory |
| `apply_patch` | each file the patch adds, updates, deletes or moves to |
| `mcp__<server>__<tool>` | an MCP call; GitHub servers by name, or declared with `--github-servers` |

The hook never answers "allow". Codex's own sandbox and approval policy still apply after a
pass-through. In the tests, the `workspace-write` sandbox refused a commit (`.git` is read-only
there unless you add it), and the approval policy refused an MCP read.

## 5. Review the hook in Codex

A project hook runs only after you **review** it in Codex. An unreviewed hook is skipped
**without a warning**: in a test without the review, a `git push` went through. Start `codex` in
the repository and approve the `comforge-hook` entry when Codex lists hooks to review. Then check,
read only, whether Codex holds any review for this hooks file:

```sh
npx comforge agent hooks status --client codex
```

Its `review.recorded` field answers that question and nothing more. A changed hook is listed for
review again.

<a id="modes-and-failure"></a>

## 6. Switch the hook to enforce

After reading what observe mode logged, enforce it. Read the plan, then write; Codex lists the
changed hook for review again:

```sh
npx comforge agent install --client codex --hooks --mode enforce --fail-closed --force
npx comforge agent install --client codex --hooks --mode enforce --fail-closed --force --write
```

```text [output]
  hooks: {"client":"codex","path":".codex/hooks.json", …,"mode":"enforce","failClosed":true, …,"entry":{"matcher":"Bash|apply_patch|Edit|Write|mcp__.*","hooks":[{"type":"command","command":"\"$(git rev-parse --show-toplevel)\"/node_modules/.bin/comforge-hook codex --mode enforce --fail-closed","timeout":10,"onFailure":"block"}]}, …}
```

| | Behaviour observed with 0.173 |
|---|---|
| `observe` | nothing denied; each would-be denial recorded locally (redacted) |
| `enforce` | governed calls denied with guidance |
| `enforce --fail-closed` | also writes `onFailure: "block"`: with the evaluator missing, Codex blocked every call ("PreToolUse hook failed. This hook is configured to block continuation on failure") |
| hook not reviewed, or project not trusted | the hook does not run (fail-open) |

Codex reads the same deny answer as Claude Code, and it showed the agent the reason before the
call ran.

**Test-first initiatives (cli 0.19.0+).** When an initiative runs the
[TDD policy](../concepts/test-driven-development.md), this same hook enforces its phases. Before
the cycle's failing tests are verified, it denies production edits. After that, it denies edits
to the verified tests. Nothing else needs installing. In real Codex 0.144.6 sessions it denied `apply_patch` and a shell
redirect before RED, and an `apply_patch` of the verified test after it. Those sessions ran with
the hook review bypassed (`--dangerously-bypass-hook-trust`), because Codex could not list hooks
in that environment ([evidence](../reports/tdd-001.md#real-hosts)). Codex's `workspace-write`
sandbox keeps `.git` read-only, so run `comforge tdd` and `verify` outside it.

`--mode observe --tdd-mode enforce` (cli 0.20.0+) lets these TDD rules deny while the general
rules only observe ([precedence](../concepts/test-driven-development.md#where-it-is-enforced)).
The same Codex limits apply: the hook runs only in a trusted project after you review it, and an entry changed
by `--tdd-mode` is listed for review again.

## Verify the server Codex will start

Start the server with the same arguments as `.codex/config.toml`, from the repository root, and
ask what it lists, without Codex or a model:

```sh
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"1"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
| node_modules/.bin/comforge-mcp --repository . --profile read-only --compact-discovery --toolset knowledge \
| node -e 'for (const l of require("fs").readFileSync(0, "utf8").trim().split("\n")) { const r = JSON.parse(l).result; console.log(r.serverInfo ? `${r.serverInfo.name} ${r.serverInfo.version}` : r.tools.map((t) => t.name).join("\n")); }'
```

```text [output]
comforge-mcp 0.12.2
comforge_capabilities
comforge_knowledge_search
comforge_knowledge_get
comforge_knowledge_status
```

The server found the configuration on the base branch and lists four read-only tools:
everything Codex can call through it.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `git push` goes through with the hook installed | the project is not trusted, or the hook was not reviewed in Codex: it is skipped without a warning | trust the project and review the hook (steps 3 and 5); `agent hooks status --client codex` shows whether a review is recorded |
| every call blocked: "PreToolUse hook failed" | `--fail-closed` and the evaluator is missing, for example in a nested repository or submodule whose root has no `node_modules` | run Codex from a working tree whose root has the pinned packages installed; without `--fail-closed`, in `observe`, the hook failure lets the call proceed unchecked |
| the plan refuses to add the server to `.codex/config.toml` | the file already defines `mcp_servers` in a way an appended table could conflict with | add the entry the plan gives by hand |
| `comforge-mcp: … has no comforge.config.json on its base branch` (exit 2) | the configuration is not on the fetched `origin/<base>` | commit and push `comforge.config.json`, then `git fetch` |
| a commit refused after the hook passed it | Codex's `workspace-write` sandbox keeps `.git` read-only | commit in a terminal of your own; the sandbox stays as it is |

Every other code: [errors](../reference/errors.md).

<a id="remove"></a>

## Remove

```sh
npx comforge agent hooks uninstall --client codex --write   # removes only Comforge's entry
```

Remove the marked block from `.codex/config.toml` and the skills under `.agents/skills/` by hand
if you no longer want them.

<a id="recovery-and-handover"></a>

## Next steps

- Continue an initiative in a new session, or from another agent, with
  `comforge context --initiative ID` (or `comforge_context`): the state is in the primary
  clone's `.git/comforge/`, not in Codex. In the cross-agent trial Codex continued an initiative
  another agent had started, from the handover skill and that brief alone.
- Give the agent write tools only when it needs them:
  [choose a tool set](../getting-started/quickstart-mcp.md#choose-a-tool-set).
- What the hook covers and what it cannot see:
  [tool-call enforcement](../concepts/tool-call-enforcement.md). The end-to-end script CI runs
  for the skills and the read-only server: [recipe 15](../recipes/15-agent-setup-and-compact-reads.md).

Evidence for the verified facts above: `evidence/agent-interop-001/`.
