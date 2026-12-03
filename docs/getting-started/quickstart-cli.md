# Quickstart

You need Node.js 22.18+ or Bun 1.4+, Git 2.30+, and macOS or Linux
([runtimes](../reference/compatibility.md)). Start with path 1: it is read-only and needs no
GitHub credential. Path 2 adds governed writes when you want them.

Use the project-local executable (`npx comforge` runs `node_modules/.bin/comforge`). In a
workflow you trust, never run `npx @comforge/cli@…`, `bunx` or a version range: they run
whatever the registry serves, outside your lockfile.

## Path 1 — your agent reads your history (read-only)

### Search what was decided

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/knowledge   # or: bun add -d --exact …
npx comforge knowledge search "decision"          # then a topic your documents discuss
npx comforge knowledge get --path docs/decisions/0001-widget-cache.md --outline
```

This works in any Git repository with committed Markdown, with no configuration and no remote.
Each result names its file, its section, whether the text is committed and how fresh the index
is. Matching is by word, so "chose" doesn't find "choose"; hybrid ranking through the SDK covers
paraphrases ([recipe 12](../recipes/12-knowledge-retrieval.md)). The index lives in `.comforge/knowledge/`, which Git ignores
([recipe 12](../recipes/12-knowledge-retrieval.md)).

### Route tasks and give your agent skills

```sh
npx comforge init --write                                                # comforge.config.json, detected
npx comforge context --task "why was the widget cache decided" --agent   # task kind and where to start
npx comforge agent install --client claude-code --write                  # four skills under .claude/skills
```

`init` detects the owner and name from a GitHub `origin` remote. Without one it writes nothing,
exits 1 and names the fields to set. `context` reads `comforge.config.json` from the working
tree; it doesn't need to be committed.
Review the generated skills like code, then commit them
([recipe 15](../recipes/15-agent-setup-and-compact-reads.md)).

### Optional: a read-only MCP server

```sh
npm install --save-dev --save-exact @comforge/mcp
git add comforge.config.json package.json package-lock.json
git commit -m "chore: configure comforge" && git push origin main
npx comforge agent install --client claude-code --mcp --toolset knowledge --offline --write
```

The server only trusts the configuration on your base branch. It reads `comforge.config.json`
from the last fetched `origin/<base>`, never from the working tree, and exits with an error until
it is there. The push uses your normal Git credentials; Comforge gets none. The generated
`.mcp.json` starts `node_modules/.bin/comforge-mcp` read-only, with the four knowledge tools
([MCP quickstart](quickstart-mcp.md), [agent setup](../integrations/README.md)).

## Path 2 — governed changes

```sh
npm install --save-dev --save-exact @comforge/cli
npx comforge init --governed           # a plan, and the decisions it leaves to you
npx comforge init --governed --write   # then set security.authorization; review the validation commands
git add comforge.config.json package.json package-lock.json
git commit -m "chore: configure comforge" && git push origin main
export GITHUB_TOKEN=…                  # or the variable or command the configuration names
npx comforge doctor                    # read-only; lifecycle.ready lists what is still missing
```

Two decisions belong to the repository owner, on the base branch:
- **Authorization.** The operator, or owner-signed grants
  ([authorization](../security/authorization-and-trust.md)). Until `security.authorization` is
  set, every write is refused with `authorization-required`.
- **Issue capabilities.** Publishing a specification issue needs `issues:create`. Adopting a
  hand-written issue needs `issues:update`. Neither is on by default.

Then, for each ticket:

```sh
npx comforge start ACME-101 --issue 12    # checks the specification, makes a checkout on agent/acme-101
# …work and commit there, with a "Ticket: ACME-101" trailer…
npx comforge verify ACME-101               # your validation commands, on the committed head
npx comforge deliver ACME-101 --title "Add the widget cache" --result result.json            # plan
npx comforge deliver ACME-101 --title "Add the widget cache" --result result.json --execute  # PR + record
# …people review and merge on GitHub…
npx comforge cleanup 34 --execute
```

Every command that writes is a dry run without `--execute`. CI runs this path, writes included,
against a local synthetic GitHub exactly as written in
[recipe 1](../recipes/01-first-governed-initiative.md); it was not run against github.com for
this page. An interrupted write is settled with `recover`
([recipe 4](../recipes/04-interrupted-handover-and-recovery.md)). Existing issues and pull
requests: [adopting existing work](existing-repository.md). Exit and error codes:
[errors](../reference/errors.md#cli-error-codes).

## What this took on a clean machine

Recorded on 2026-12-02 in a new repository, with the published `@comforge/cli` 0.14.1,
`@comforge/knowledge` 0.1.0 and `@comforge/mcp` 0.9.5, Node.js 26.3 and npm 11.16 with an empty
cache, on macOS. A local bare repository stood in for GitHub.

| | |
|---|---|
| Install (cli + knowledge, then mcp) | 3.3 s and 2.1 s; 92 packages, 28 MB in `node_modules` |
| First search, index included | under 1 s |
| The README's four commands, again in a new repository | 5.0 s in all (install 3.1 s, search 1.1 s); with no `origin` remote, `init` refused and wrote nothing |
| Written by hand | nothing: `init --write` detected the owner, name, base branch and test command |
| Generated | `comforge.config.json` (32 lines), four `SKILL.md` files (54 lines), `.mcp.json` (18 lines) |
| MCP server before the configuration was pushed | refused, exit 2: "has no comforge.config.json on its base branch" |
| MCP server after the push | started read-only with four tools: `comforge_capabilities` and three knowledge tools |
| `doctor` with no token set | `lifecycle.ready: false`, one blocker: the credential |

Not measured: how long a person takes to read this page or choose an authorization mode.

## Upgrades, rollback and credentials

- **Pin exact versions** and run the installed executables.
- **Upgrade** with `comforge consumer update`. It reads the new release back against its public
  Git release (integrity, files, provenance) before installing it, and restores everything on
  failure. `--rollback` goes back the same way
  ([recipe 14](../recipes/14-consumer-verify-and-update.md)).
- **Credentials stay yours.** Comforge reads the configured one per process, never stores it and
  never hands it to an agent. Set it only where GitHub commands run.
- **Without Comforge** everything here is plain Git, GitHub and your own test commands. An agent
  that can't reach Comforge falls back to its own search, reads and Git.

Next: [configuration](../reference/configuration.md), [CLI reference](../reference/cli.md),
[which interface to use](../reference/tool-selection.md),
[remote HTTP MCP](../recipes/17-remote-http-mcp.md).
