<a id="opencode"></a>

# Set up OpenCode with Comforge

Give OpenCode your repository's committed decisions through task skills and a read-only MCP
server, then a plugin that denies direct pushes, merges and GitHub writes before they run. This
page is for OpenCode 2; OpenCode 1.x is not supported.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge agent install --client opencode --mcp --toolset knowledge   # a plan: writes nothing
```

## Before you begin

- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later.
- **Packages:** `@comforge/cli` 0.18.2, `@comforge/mcp` 0.12.2 and `@comforge/knowledge` 0.1.2
  (the output on this page comes from those versions).
- **Repository:** `comforge.config.json` committed and pushed to the base branch. The server
  reads it from the last fetched `origin/<base>`, never from the working tree. Create it with
  `npx comforge init`, read the plan, then rerun with `--write`.
- **Writes:** step 2 writes `.agents/skills/` and `opencode.json`; step 4 writes
  `.opencode/plugins/comforge/index.ts`. All in the repository, nothing without `--write`. The
  knowledge tools read only the local repository and need no credential.
- **What was verified with OpenCode** (cli 0.18.0 candidate, December 2026): real `opencode run`
  sessions with OpenCode 2.4.5 on macOS (free `opencode/` models), in throwaway repositories with
  a local bare origin.
  - **Denied before the call ran:** the plugin denied `git push`, `gh pr merge`, edits and
    deletions of its own files, and GitHub MCP writes, including writes made from inside
    OpenCode's code mode. The stub server's log shows the denied writes never executed.
  - **Comforge's MCP tools:** the knowledge tools answered with a citation.
  - **Fail-closed:** a fail-closed plugin blocked every call when its adapter was missing.
  - **Cross-agent trial:** OpenCode reviewed another agent's initiative, verified its head and
    published it through Comforge.
  - **Linux:** a live session in a container: the generated plugin loaded and denied
    `git push`; install, check and uninstall worked.
  - **Not exercised:** OpenCode 1.x (its plugin API differs and is not supported), artifact
    exchange, and Windows.

<a id="install"></a>

## 1. Install the packages

Install at exact versions: the server and the plugin's adapter come from the project's own
`node_modules`, never `npx` or a download.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
```

## 2. Write the skills and the read-only server

Read the plan, then write it. `--toolset knowledge` limits the server to capabilities and the
three knowledge reads:

```sh
npx comforge agent install --client opencode --mcp --toolset knowledge
```

```text [output]
comforge agent
  schema: comforge-agent-install/v1
  client: opencode
  written: false
  files: [{"path":".agents/skills/comforge-history/SKILL.md","action":"create","bytes":1036},{"path":".agents/skills/comforge-handover/SKILL.md","action":"create","bytes":2304},{"path":".agents/skills/comforge-task-routing/SKILL.md","action":"create","bytes":804},{"path":".agents/skills/comforge-delivery/SKILL.md","action":"create","bytes":1545}]
  mcp: {"path":"opencode.json","action":"create","server":{"type":"local","command":["sh","-c","exec \"$(git rev-parse --show-toplevel)\"/node_modules/.bin/comforge-mcp --repository \"$(git rev-parse --show-toplevel)\" --profile read-only --compact-discovery --toolset knowledge"]}, …}
  startupChars: {"skillListing":707,"note":"OpenCode lists each skill's name and description and loads a body only when it is used"}
  next: ["rerun with --write to create the files"]
```

```sh
npx comforge agent install --client opencode --mcp --toolset knowledge --write
git status --short -uall
```

```text [output]
?? .agents/skills/comforge-delivery/SKILL.md
?? .agents/skills/comforge-handover/SKILL.md
?? .agents/skills/comforge-history/SKILL.md
?? .agents/skills/comforge-task-routing/SKILL.md
?? opencode.json
```

```json [opencode.json]
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "comforge": {
        "type": "local",
        "command": [
          "sh",
          "-c",
          "exec \"$(git rev-parse --show-toplevel)\"/node_modules/.bin/comforge-mcp --repository \"$(git rev-parse --show-toplevel)\" --profile read-only --compact-discovery --toolset knowledge"
        ]
      }
    }
  }
}
```

The server goes under `mcp.servers` (the OpenCode 2 layout), in the `opencode.json(c)` the
project already has, or a new `opencode.json`. A file with comments is never rewritten, because
its comments would be lost: the plan gives the entry to add by hand. A file in the OpenCode 1
layout is refused. OpenCode also reads `.claude/skills/`, so skills already installed there for
Claude Code are reused rather than copied. Review the files like code and commit them.

## 3. Restart OpenCode

Restart OpenCode in the repository; `opencode mcp list` shows `comforge`. OpenCode may list MCP
tools inside its code mode unless the server sets `codemode: false`.

<a id="how-the-plugin-works"></a>

## 4. Add the plugin in observe mode

OpenCode loads project plugins at startup without asking, so review this file before you
commit it. Observe mode denies nothing; it records each would-be denial locally. Plan first:

```sh
npx comforge agent install --client opencode --hooks
```

```text [output]
  hooks: {"client":"opencode","path":".opencode/plugins/comforge/index.ts","scope":"project","action":"create","mode":"observe","failClosed":false, …,"entry":{"plugin":".opencode/plugins/comforge/index.ts"},"executable":{"command":"@comforge/cli/hooks/opencode","version":"0.18.2","verifiedBy":"installed-version"}, …,"activation":["OpenCode loads project plugins at startup: restart OpenCode (and its background service, `opencode service restart`) in the repository; `opencode plugin list` shows comforge."], …}
```

Then write it, probe it, and restart OpenCode and its background service:

```sh
npx comforge agent install --client opencode --hooks --write
npx comforge agent hooks check --client opencode
opencode service restart
```

This writes one generated plugin, `.opencode/plugins/comforge/index.ts`, that begins with
Comforge's marker. It registers on `tool.hook("execute.before")` and then loads the project's
installed adapter, `@comforge/cli/hooks/opencode`, in the OpenCode process: about 0.02 ms per
call after a one-time load of about 70 ms. Command hooks, by contrast, start a process for every
call (about 80 ms).

On a denial the plugin throws, and OpenCode fails the call with the reason before anything runs.
Otherwise it returns without touching the call, so OpenCode's own `permissions` and `policies`
still decide. The plugin never rewrites a call and never answers a permission request.

| OpenCode tool | Read as |
|---|---|
| `shell` | the command line, in its `workdir` |
| `edit`, `write` | the file `path` |
| `patch` | each file the patch adds, updates, deletes or moves to |
| `<server>_<tool>` | an MCP call. A server name can contain `_`, so a name counts as GitHub's when any `_` prefix is a GitHub server, by name or declared with `--github-servers` (declared names are compared in OpenCode's form, with `.` and other characters replaced by `_`) |

## 5. Switch the plugin to enforce

After reading what observe mode logged, enforce it. Read the plan, then write:

```sh
npx comforge agent install --client opencode --hooks --mode enforce --fail-closed --force
npx comforge agent install --client opencode --hooks --mode enforce --fail-closed --force --write
```

With `--fail-closed`, a plugin whose adapter cannot load blocks every call it would have
checked. The hook is registered before the adapter loads, because OpenCode skips a plugin that
fails to load. Without it, OpenCode prints a warning and runs calls unchecked.

**Test-first initiatives (cli 0.19.0+).** When an initiative runs the
[TDD policy](../concepts/test-driven-development.md), this same hook enforces its phases. Before
the cycle's failing tests are verified, it denies production edits. After that, it denies edits
to the verified tests. Nothing else needs installing. In a real OpenCode 2.4.5 session it
denied `write` and a shell redirect before RED, and an `edit` after it
([evidence](../reports/tdd-001.md#real-hosts)).

`--tdd-mode` gives these TDD rules their own mode, so they can deny while the general rules only
observe; the plugin takes it as its `tddMode` option (cli 0.20.0+;
[precedence](../concepts/test-driven-development.md#where-it-is-enforced)).

<a id="native-rules-or-comforge"></a>

## 6. Keep OpenCode's native rules as well

OpenCode's `permissions` and `policies` are good native controls. In one live run (n=1 per
case), rules denying `shell` `git push *` and `gh pr *`, plus the MCP tool, did block:

- a direct push
- `cd . && git push`
- the MCP write

They did **not** block `sh -c 'git push …'`, and the Comforge plugin did. Use both: native rules
for what you can name, Comforge for the governed classes, wrappers and its own configuration.

## Verify the server OpenCode will start

Start the server with the same arguments as `opencode.json`, from the repository root, and ask
what it lists, without OpenCode or a model:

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
everything OpenCode can call through it.

## Set up in two turns

From cli 0.32.0, an agent can set Comforge up with [one reviewed plan](../getting-started/onboarding.md#one-reviewed-plan).
It takes two turns: OpenCode shows the plan and asks, you answer, and it applies exactly that plan. With `opencode run`,
which ends after the first turn, send the answer to the same session:

```sh
opencode run --session <id> "Yes, apply that plan."
```

An answer given before the plan exists is not an approval of it, so OpenCode still asks once.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| OpenCode runs calls unchecked after installing the plugin | the plugin could not load its adapter (the installed `@comforge/cli` has none, or dependencies are missing) and is not fail-closed | `npx comforge agent hooks check --client opencode`; reinstall with `--fail-closed` to block instead |
| the plan gives an entry to add by hand | `opencode.json(c)` has comments, which a rewrite would lose | add the entry yourself |
| the plan refuses `opencode.json` | the file uses the OpenCode 1 layout | move to OpenCode 2; 1.x is not supported |
| uninstall refuses the plugin | the file changed since Comforge wrote it | review the change, then rerun with `--force` |
| `comforge-mcp: … has no comforge.config.json on its base branch` (exit 2) | the configuration is not on the fetched `origin/<base>` | commit and push `comforge.config.json`, then `git fetch` |

Every other code: [errors](../reference/errors.md).

<a id="remove"></a>

## Remove

```sh
npx comforge agent hooks uninstall --client opencode --write
```

Uninstall refuses a file that has changed unless you pass `--force`, and never removes a file
without Comforge's marker. Remove the `comforge` entry from `opencode.json` and the skills under
`.agents/skills/` by hand if you no longer want them.

## Next steps

- Give the agent write tools only when it needs them:
  [choose a tool set](../getting-started/quickstart-mcp.md#choose-a-tool-set).
- What the plugin covers and what it cannot see:
  [tool-call enforcement](../concepts/tool-call-enforcement.md).
- The end-to-end script CI runs for the skills and the read-only server:
  [recipe 15](../recipes/15-agent-setup-and-compact-reads.md).

Evidence for the verified facts above: `evidence/agent-interop-001/`.
