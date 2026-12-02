# Quickstart

Status: published (`@comforge/cli` 0.11.0, `@comforge/mcp` 0.9.0, `@comforge/knowledge` 0.1.0).
Requirements: Node.js ≥ 22.18 or Bun ≥ 1.4, Git ≥ 2.30, macOS or Linux
([runtimes](../reference/compatibility.md)).

Choose the path that fits your goal. The first is read-only and needs no GitHub credential. The
second adds governed writes. Both were run end to end in disposable repositories with the
released packages ([measurements](../../evidence/documentation-002/quickstart.json)).

| | Path 1 · engineering intelligence | Path 2 · governed lifecycle |
|---|---|---|
| You get | decision and history search, task routing, agent skills, an optional read-only MCP server | specification-bound work, isolated checkouts, validation of the exact commit, recorded delivery and recovery |
| Packages | `@comforge/cli` + `@comforge/knowledge`; `@comforge/mcp` only for the MCP server | `@comforge/cli`, plus the others as you need them |
| GitHub credential for Comforge | none | a token in the environment variable or command the configuration names |
| Configuration | none for search; `comforge.config.json` in the working tree for routing; on the pushed base branch for the MCP server | `comforge.config.json` on the base branch, with an authorization mode |

Every command below runs the **project-local** executable (`npx comforge` resolves
`node_modules/.bin/comforge`). Never use `npx @comforge/cli@…`, `bunx` or a version range in a
trusted workflow: they run whatever the registry serves, outside your lockfile.

## Path 1 — engineering intelligence (read-only)

### 1a. Search committed decisions (no configuration, no network)

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/knowledge
npx comforge knowledge search "why do we cache widgets"     # builds the index on first use
npx comforge knowledge get --path docs/decisions/0001-widget-cache.md --outline
```

Search works in any Git repository with committed Markdown, without `comforge.config.json` and
without a remote. Each result carries its path, its section, whether it is committed and the
index's freshness. The index lives under `.comforge/knowledge/`, which ignores itself in Git
([recipe 12](../recipes/12-knowledge-retrieval.md)).

### 1b. Route tasks and install agent skills

```sh
npx comforge init --write                                            # comforge.config.json, detected
npx comforge context --task "why was the widget cache decided" --agent   # task class and where to start
npx comforge agent install --client claude-code                      # dry run: four skills
npx comforge agent install --client claude-code --write
```

`context` needs `comforge.config.json` in the working tree. It does not need to be committed
for routing. `agent install` needs no configuration. Review the generated skills like code and
commit them ([recipe 15](../recipes/15-agent-setup-and-compact-reads.md)).

### 1c. Optional: a read-only MCP server for your agent

```sh
npm install --save-dev --save-exact @comforge/mcp
git add comforge.config.json package.json package-lock.json
git commit -m "chore: configure comforge" && git push origin main
npx comforge agent install --client claude-code --mcp --toolset knowledge --offline --write
```

**The MCP server needs the configuration on the base branch.** It reads `comforge.config.json`
from the last fetched `origin/<base>`, never from the working tree, and refuses to start until it
is there. The push uses your normal Git credentials. Comforge itself gets no GitHub credential on
this path. With `--offline` the GitHub reads are not listed. The generated `.mcp.json` launches
`node_modules/.bin/comforge-mcp` with the read-only profile
([MCP quickstart](quickstart-mcp.md)).

## Path 2 — governed lifecycle

```sh
npm install --save-dev --save-exact @comforge/cli
npx comforge init --governed   # plan: governance sections + the owner decisions it leaves to you
npx comforge init --governed --write   # then set security.authorization and review the validation commands
git add comforge.config.json package.json package-lock.json
git commit -m "chore: configure comforge" && git push origin main
export GITHUB_TOKEN=…          # or the variable or command the configuration names
npx comforge doctor            # read-only; lifecycle.ready and its blockers say what is still missing
```

Publishing a new specification issue needs `issues:create`, and adopting an existing one
(`spec adopt`) or replacing one needs `issues:update`. Neither is granted by default: both are owner
decisions on the base branch. An existing repository with hand-written issues and open pull
requests: [recipe 18](../recipes/18-brownfield-adoption.md).

Choose an authorization mode in the committed configuration: the operator, or owner-signed grants
([authorization](../security/authorization-and-trust.md)). With `security.authorization` unset,
every write is refused with `authorization-required`.

```sh
npx comforge start ACME-101 --issue 12    # verify the spec, isolated checkout on agent/acme-101
# …work and commit in the printed checkout, with a "Ticket: ACME-101" trailer…
npx comforge verify ACME-101               # your validation commands on the committed head
npx comforge deliver ACME-101 --title "Add the widget cache" --result result.json          # plan
npx comforge deliver ACME-101 --title "Add the widget cache" --result result.json --execute
# …people review and merge on GitHub…
npx comforge cleanup 34 --execute
```

Every writing command is a dry run without `--execute`. This path, including every write, runs in
CI against a local synthetic GitHub, exactly as written in
[recipe 1](../recipes/01-first-governed-initiative.md). It was not run against github.com for
this page. Interrupted writes are settled with `recover`
([recipe 4](../recipes/04-interrupted-handover-and-recovery.md)). Exit and error codes:
[error reference](../reference/errors.md#cli-error-codes).

## What the setup measured

| | Hand-written | Generated |
|---|---|---|
| Path 1a | nothing | the derived index, ignored by Git |
| Configuration (1b, 1c, 2) | 0 lines: `init --write` detects owner, name, base branch and the test command | `comforge.config.json`, 32 lines |
| Agent assets (1b, 1c) | 0 lines | four `SKILL.md` files, 52 lines; `.mcp.json`, 15 lines |
| Path 2 additions | `security.authorization` (one line) and any validation command `init` could not detect | — |

- **Machine:** Node.js 26 and npm with an empty cache, on macOS, 2026-11-30.
- **Install:** all three packages came to 92 packages and 28 MB in `node_modules`.
- **Not measured:** how long a person takes to read this page or to choose an authorization mode.

## Pins, upgrades, rollback and credentials

- **Pin exact versions** (`--save-exact`) and run the installed executables.
- **Upgrade** with `comforge consumer update`, which reads the new release back against its
  public Git release (integrity, files, provenance) before installing it, and restores everything
  on failure. **Roll back** the same way with `--rollback`
  ([recipe 14](../recipes/14-consumer-verify-and-update.md)).
- **Credentials** are yours. Comforge reads the configured one per process, never stores it,
  and never returns it to an agent. Set it only where GitHub commands run.
- **Without Comforge**, everything here is ordinary Git, GitHub and your test commands. An agent
  that cannot use Comforge falls back to its own search, reads and Git.

Next: [configuration](../reference/configuration.md), [CLI reference](../reference/cli.md),
[which interface to use](../reference/tool-selection.md), and
[remote HTTP MCP](../recipes/17-remote-http-mcp.md).
