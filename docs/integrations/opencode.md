# OpenCode

**Verification (cli 0.18.0 candidate, December 2026):** real `opencode run` sessions with
OpenCode 2.4.5 on macOS (free `opencode/` models), in throwaway repositories with a local bare
origin.

- **Denied before the call ran:** the plugin denied `git push`, `gh pr merge`, edits and
  deletions of its own files, and GitHub MCP writes, including writes made from inside
  OpenCode's code mode. The stub server's log shows the denied writes never executed.
- **Comforge's MCP tools:** the knowledge tools answered with a citation.
- **Fail-closed:** a fail-closed plugin blocked every call when its adapter was missing.
- **Cross-agent trial:** OpenCode reviewed another agent's initiative, verified its head and
  published it through Comforge.
- **Not exercised:** OpenCode 1.x (its plugin API differs and is not supported), artifact
  exchange, and hosts other than macOS.

Evidence: `evidence/agent-interop-001/`.

## Install

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge init --write
npx comforge agent install --client opencode --mcp --hooks          # plan
npx comforge agent install --client opencode --mcp --hooks --write  # write
npx comforge agent hooks check --client opencode
```

This writes, in the repository only:

- the four skills under `.agents/skills/`. OpenCode also reads `.claude/skills/`, so skills
  already installed there for Claude Code are reused rather than copied.
- a `comforge` server under `mcp.servers` (the OpenCode 2 layout) in `opencode.json`, or in the
  `opencode.json(c)` the project already has. A file with comments is never rewritten, because
  its comments would be lost; the plan gives the entry to add by hand. A file in the OpenCode 1
  layout is refused.
- with `--hooks`, a generated plugin `.opencode/plugins/comforge/index.ts` that begins with
  Comforge's marker. Uninstall refuses a file that has changed unless you pass `--force`, and
  never removes a file without the marker.

## How the plugin works

OpenCode loads project plugins at startup without asking, which is why the agent configuration
rules below matter. The generated plugin registers on `tool.hook("execute.before")` and then
loads the project's installed adapter, `@comforge/cli/hooks/opencode`. The adapter runs in the
OpenCode process: about 0.02 ms per call after a one-time load of about 70 ms. Command hooks,
by contrast, start a process for every call (about 80 ms).

On a denial the plugin throws, and OpenCode fails the call with the reason before anything runs.
Otherwise it returns without touching the call, so OpenCode's own `permissions` and `policies`
still decide. The plugin never rewrites a call and never answers a permission request.

| OpenCode tool | Read as |
|---|---|
| `shell` | the command line, in its `workdir` |
| `edit`, `write` | the file `path` |
| `patch` | each file the patch adds, updates, deletes or moves to |
| `<server>_<tool>` | an MCP call. A server name can contain `_`, so a name counts as GitHub's when any `_` prefix is a GitHub server, by name or declared with `--github-servers` (declared names are compared in OpenCode's form, with `.` and other characters replaced by `_`) |

With `--fail-closed`, a plugin whose adapter cannot load blocks every call it would have checked.
The hook is registered before the adapter loads, because OpenCode skips a plugin that fails to
load. Without it, OpenCode prints a warning and runs calls unchecked.

## Native rules or Comforge?

OpenCode's `permissions` and `policies` are good native controls. In one live run (n=1 per
case), rules denying `shell` `git push *` and `gh pr *`, plus the MCP tool, did block:

- a direct push
- `cd . && git push`
- the MCP write

They did **not** block `sh -c 'git push …'`, and the Comforge plugin did. Use both: native rules
for what you can name, Comforge for the governed classes, wrappers and its own configuration.

## Remove

```sh
npx comforge agent hooks uninstall --client opencode --write
```
