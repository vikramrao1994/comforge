# CLI quickstart

Status: published (`@comforge/cli` 0.11.0, `@comforge/mcp` 0.9.0, `@comforge/knowledge` 0.1.0).
Requirements: Node.js ≥ 22.18 or Bun ≥ 1.4, Git ≥ 2.30, macOS or Linux, and a repository whose
`origin` is on github.com or GitHub Enterprise ([runtimes](../reference/compatibility.md)).

## 1. Install and configure (required)

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
#   or: bun add -d --exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge init            # preview the configuration detected from the repository
npx comforge init --write    # write comforge.config.json
git add comforge.config.json package.json package-lock.json
git commit -m "chore: configure comforge" && git push origin main
npx comforge doctor          # read-only: runtime, Git, configuration, credential, ledger
```

**The configuration must be on the base branch.** `start`, `spec publish` and the MCP server read
`comforge.config.json` from the last fetched `origin/<base>`, never from your working tree.
Until it is pushed, `doctor` warns and `comforge-mcp` refuses to start. `@comforge/mcp` and
`@comforge/knowledge` are optional: leave out the ones you do not need.

## 2. Engineering memory (optional, offline)

```sh
npx comforge knowledge search "why do we cache widgets"            # builds the index on first use
npx comforge knowledge get --path docs/decisions/0001-widget-cache.md --outline
```

The index covers committed Markdown and is ignored by Git. It needs no credential and no network.
Every result carries its path, its section, whether it is committed and the index's freshness
([recipe 12](../recipes/12-knowledge-retrieval.md)).

## 3. Agent context (optional)

```sh
npx comforge context --task "why was the widget cache decided" --agent   # task class, where to start
npx comforge agent install --client claude-code --mcp                  # a dry run: what it would write
npx comforge agent install --client claude-code --mcp --write          # four skills and .mcp.json
```

Review the generated files like code and commit them
([recipe 15](../recipes/15-agent-setup-and-compact-reads.md), [Claude Code](../integrations/claude-code.md)).

## 4. Governed delivery (optional; needs a credential and an authorization mode)

Choose an authorization mode in the committed configuration before any write
([authorization](../security/authorization-and-trust.md)). With `security.authorization` unset,
every write is refused with `authorization-required`.

```sh
npx comforge start ACME-101 --issue 12   # verify the spec, isolated checkout on agent/acme-101
# …work and commit in the printed checkout, with a "Ticket: ACME-101" trailer…
npx comforge verify ACME-101              # validation commands on the committed head
npx comforge deliver ACME-101 --title "Add the widget cache" --result result.json          # plan
npx comforge deliver ACME-101 --title "Add the widget cache" --result result.json --execute
# …people review and merge on GitHub…
npx comforge cleanup 34 --execute
```

Every writing command is a dry run without `--execute`. `--agent` prints one line of JSON, errors
included. Exit codes and error codes are listed by `comforge capabilities` and in the
[error reference](../reference/errors.md#cli-error-codes). The full workflow, tested in CI:
[recipe 1](../recipes/01-first-governed-initiative.md).

## What this setup measured

These numbers come from a fresh repository with the released packages, on 2026-11-30, using
Node.js 26 and npm with an empty cache. They describe this setup only.

| | Hand-written | Generated |
|---|---|---|
| Configuration | 0 lines (`init --write` detects owner, name, base branch and the test command) | `comforge.config.json`, 32 lines |
| Agent assets (optional) | 0 lines | four `SKILL.md` files, 52 lines; `.mcp.json`, 15 lines |
| Ignore rules | your usual `node_modules/` | the index directory carries its own `.gitignore` |
| Commands to a working `doctor` | install, `init --write`, commit and push, `doctor` | — |

- **Install:** 92 packages and 28 MB in `node_modules`.
- **Network:** `knowledge`, `context` and `agent install` needed none, and neither did the MCP
  server with `--offline`.
- **Not measured:** how long a person takes to read the documentation or to choose an
  authorization mode.

Your repository's provisioning and validation commands may need editing. `init` detects them,
but cannot know your project's own checks.

## Pins, upgrades, rollback and credentials

- **Pin exact versions** (`--save-exact`). Commands in trusted workflows run the installed
  `node_modules/.bin/comforge`. A floating `npx @comforge/cli@latest` would execute whatever
  the registry serves, so do not use one there.
- **Upgrade** with `comforge consumer update`, which reads the new release back against its
  public Git release (integrity, files, provenance) before installing it, and restores
  everything on failure. **Roll back** the same way with `--rollback`
  ([recipe 14](../recipes/14-consumer-verify-and-update.md)).
- **Offline:** `knowledge`, `context`, `agent install` and `comforge-mcp --offline` (knowledge and
  initiative reads) ran with no network in the measurement above. GitHub commands need the
  network and a credential.
- **Credentials** are yours. The configuration names an environment variable or a command
  (`GITHUB_TOKEN` by default). Comforge reads it per process, never stores it, and never
  returns it to an agent. Set it only where GitHub commands run.
- **Without Comforge**, everything here is ordinary Git, GitHub and your test commands. An
  agent that cannot use Comforge falls back to its own search, reads and Git.

Next: [configuration](../reference/configuration.md), [CLI reference](../reference/cli.md),
[which interface to use](../reference/tool-selection.md),
[recovery](../troubleshooting/migration-and-recovery.md).
