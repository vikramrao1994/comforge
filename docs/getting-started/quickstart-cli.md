<a id="quickstart"></a>

# Quickstart: your first search, then your agent

Go from an empty Git repository to a search that finds why something was decided, then give
your coding agent the same search and task routing. It takes a few minutes, reads only your
local repository, and needs no credential. Governed changes come last, and are optional.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/knowledge
npx comforge knowledge search "decision"
```

## Before you begin

- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later; macOS or Linux
  ([runtimes](../reference/compatibility.md)).
- **Packages:** `@comforge/cli` 0.18.2 and `@comforge/knowledge` 0.1.2, plus `@comforge/mcp`
  0.12.2 for the optional MCP server. The output on this page comes from those versions.
- **Repository:** any Git repository with committed Markdown. Step 1 creates one; skip it if you
  already have one.
- **Credentials and network:** steps 1 to 5 read nothing from GitHub and need no credential.
  Only the optional [governed changes](#optional-make-governed-changes) call GitHub.
- **Writes:** the search writes a derived index to `.comforge/knowledge/`, which Git ignores.
  Step 5 writes `comforge.config.json` and four skills under `.claude/skills/` in your working
  tree, and nothing else.
- **Run the project-local executable.** `npx comforge` runs `node_modules/.bin/comforge`. In a
  workflow you trust, never run `npx @comforge/cli@…`, `bunx` or a version range: they run
  whatever the registry serves, outside your lockfile.

<a id="path-1--your-agent-reads-your-history-read-only"></a>

## 1. Create a repository with one decision record

A decision record is ordinary Markdown under `docs/`. This one says why prices are cached for
five minutes:

```sh
mkdir widgets && cd widgets
git init -b main
mkdir -p docs/decisions
cat > docs/decisions/0001-widget-cache.md <<'EOF'
# 0001 — Cache widget prices for five minutes

Status: accepted

## Context

Widget prices come from the pricing service, which is slow under load.

## Decision

We cache prices for five minutes, not an hour.

## Rejected alternatives

An hour-long cache showed stale prices at checkout during the March sale.
EOF
echo node_modules/ > .gitignore
npm init -y
git add -A && git commit -m "docs: widget cache decision"
```

Only committed text counts as evidence, so commit before you search.

<a id="search-what-was-decided"></a>

## 2. Install the CLI and search what was decided

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/knowledge   # or: bun add -d --exact …
npx comforge knowledge search "decision"          # then a topic your documents discuss
```

```text [output]
comforge knowledge
  kind: search
  freshness: {"status":"refreshed", … "head":"dac3e348f4cc…","indexedHead":"dac3e348f4cc…", …}
  query: {"terms":["decision"],"tickets":[],"phrases":[]}
  results: [{"rank":1, … "document":{"path":"docs/decisions/0001-widget-cache.md",
    "title":"0001 — Cache widget prices for five minutes", … "docType":"decision", …
    "gitState":"committed","committed":true, …},"sections":[{ … "heading":"Decision", …
    "lines":{"start":9,"end":12},"snippet":"## «Decision» We cache prices for five minutes, not an hour."}]}]
  truncated: false
```

Each result names its file, its best section with line numbers, whether the text is committed,
and how fresh the index is. The first search built the index; later searches refresh it to
`HEAD` first. Matching is by word, so "chose" doesn't find "choose"; hybrid ranking through the
SDK covers paraphrases ([hybrid retrieval](../guides/hybrid-retrieval.md)). Filters, `--json`
and what you may cite: [search your repository's decisions](../guides/find-decisions.md).

## 3. Read only the section you need

An outline lists a document's sections and their sizes; a section read returns only that text.

```sh
npx comforge knowledge get --path docs/decisions/0001-widget-cache.md --outline
npx comforge knowledge get --path docs/decisions/0001-widget-cache.md --section "Rejected alternatives"
```

The second command prints:

```text [output]
  mode: sections
  sections: [{ … "heading":"Rejected alternatives", … "lines":{"start":13,"end":16},"bytes":100,
    "content":"## Rejected alternatives\n\nAn hour-long cache showed stale prices at checkout during the March sale.\n","truncated":false}]
```

## 4. Name the GitHub repository

`comforge init` reads the owner and name from a GitHub `origin` remote. The repository from
step 1 has none, so add the URL of the GitHub repository it belongs to. Nothing is pushed or
fetched:

```sh
git remote add origin https://github.com/acme/widgets.git
```

Skip this step in a clone of a GitHub repository; it already has the remote.

<a id="route-tasks-and-give-your-agent-skills"></a>

## 5. Route tasks and give your agent skills

```sh
npx comforge init --write                                                # comforge.config.json, detected
npx comforge context --task "why was the widget cache decided" --agent   # task kind and where to start
npx comforge agent install --client claude-code --write                  # four skills under .claude/skills
```

`init` writes `comforge.config.json` with the owner, name, base branch and test command it
detected (`acme/widgets`, `main` and `npm run test` here). `agent install` prints the files it
wrote:

```text [output]
comforge agent
  schema: comforge-agent-install/v1
  client: claude-code
  written: true
  files: [{"path":".claude/skills/comforge-history/SKILL.md","action":"create","bytes":1036},
    {"path":".claude/skills/comforge-handover/SKILL.md","action":"create","bytes":2304},
    {"path":".claude/skills/comforge-task-routing/SKILL.md","action":"create","bytes":804},
    {"path":".claude/skills/comforge-delivery/SKILL.md","action":"create","bytes":1545}]
  mcp: null
  …
  next: ["review the files like code and commit them with the repository"]
```

`context` reads `comforge.config.json` from the working tree; it doesn't need to be committed.
Review the generated skills like code, then commit them
([recipe 15](../recipes/15-agent-setup-and-compact-reads.md)). For Codex or OpenCode, pass
`--client codex` or `--client opencode` ([agent setup](../integrations/README.md)).

## Verify your agent is routed to the decision

Ask `context` the question your agent would get. With `--agent` it prints one JSON document:

```sh
npx comforge context --task "why was the widget cache decided" --agent
```

```text [output]
{"alternatives":[],"ambiguous":[],"fallback":[],"intent":{"ambiguous":[],"class":"history", …
"confidence":"high","fallback":"Use the agent's own search, read and git tools; Comforge is optional for this task.", …
"recommendation":{ … "id":"history","label":"Decisions and history", …
"start":["comforge knowledge search \"<topic>\" (MCP: comforge_knowledge_search)",
"comforge knowledge get --path P --section H (MCP: comforge_knowledge_get, mode sections)"],
"toolset":"knowledge", … "verify":"open the current source the document names; where they disagree, the code is current"}, …}
```

`class: "history"` with `confidence: "high"` means the task was recognized as a question about
past decisions. `start` names the two commands from steps 2 and 3, and `toolset: "knowledge"`
names the MCP tool set that serves them.

<a id="optional-a-read-only-mcp-server"></a>

## Optional: add the read-only MCP server

The MCP server gives your agent the same search as tools. It trusts the configuration only on
your base branch, so commit and push the configuration first. The push uses your normal Git
credentials; Comforge gets none.

```sh
npm install --save-dev --save-exact @comforge/mcp
git add comforge.config.json package.json package-lock.json
git commit -m "chore: configure comforge" && git push origin main
npx comforge agent install --client claude-code --mcp --toolset knowledge --offline --write
```

The generated `.mcp.json` starts `node_modules/.bin/comforge-mcp` read-only, with
`comforge_capabilities` and the three knowledge tools. The server reads `comforge.config.json`
from the last fetched `origin/<base>`, never from the working tree, and exits with an error until
it is there. Profiles, tool sets and how to check what the agent sees:
[run the MCP server](quickstart-mcp.md).

<a id="path-2--governed-changes"></a>

## Optional: make governed changes

Governed changes let an agent publish a pull request and a completion record, only through
dry-run plans, your validation commands and the authorization the repository owner chose. Skip
this section if you only want search and routing.

### Write the governed configuration

```sh
npm install --save-dev --save-exact @comforge/cli
npx comforge init --governed           # a plan, and the decisions it leaves to you
npx comforge init --governed --write   # then set security.authorization; review the validation commands
npx comforge doctor                    # read-only; lifecycle.ready lists what is still missing
```

If step 5 already wrote `comforge.config.json`, `init --governed --write` with cli 0.19.0
refuses with `would-overwrite`; read the preview, then add `--force` to replace it. From cli
0.20.0 (implemented, unreleased) it adds the missing governed sections and keeps every value you
set ([setting up a repository](onboarding.md#4-write-them)).

Two decisions belong to the repository owner, on the base branch:

- **Authorization.** The operator, or owner-signed grants
  ([authorization](../security/authorization-and-trust.md)). Until `security.authorization` is
  set, every write is refused with `authorization-required`.
- **Issue capabilities.** Publishing a specification issue needs `issues:create`. Adopting a
  hand-written issue needs `issues:update`. Neither is on by default.

### Commit the configuration and set the credential

```sh
git add comforge.config.json package.json package-lock.json
git commit -m "chore: configure comforge" && git push origin main
export GITHUB_TOKEN=…                  # or the variable or command the configuration names
npx comforge doctor
```

Until both are in place, `doctor` names them as blockers:

```text [output]
  lifecycle: {"ready":false,"blockers":[{"id":"credential","detail":"GITHUB_TOKEN is not set; GitHub commands will refuse", …},
    {"id":"authorization","detail":"security.authorization is not set, so every GitHub write is refused",
    "fix":"the owner sets security.authorization (operator or owner-grant) on the base branch"}], …}
```

### Run one ticket

Every command that writes is a dry run without `--execute`:

```sh
npx comforge start ACME-101 --issue 12    # checks the specification, makes a checkout on agent/acme-101
# …work and commit there, with a "Ticket: ACME-101" trailer…
npx comforge verify ACME-101               # your validation commands, on the committed head
npx comforge deliver ACME-101 --title "Add the widget cache" --result result.json   # the plan
```

Read the plan, then rerun the same `deliver` command with `--execute`: it pushes the branch,
opens the pull request and posts the completion record. People review and merge on GitHub; after
the merge, `npx comforge cleanup <PR> --execute` removes the checkout. The full walkthrough:
[run a governed change](../guides/govern-writes.md). An interrupted write is settled with
`recover` ([recipe 4](../recipes/04-interrupted-handover-and-recovery.md)). Existing issues and
pull requests: [adopting existing work](existing-repository.md).

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `init --write` exits 1 with `written: false` and "no GitHub remote detected (origin: none)" | no GitHub `origin` remote | add it ([step 4](#4-name-the-github-repository)), or set `repository.owner` and `repository.name` yourself |
| `config-missing` from `context` | no `comforge.config.json` in the working tree | run `npx comforge init --write` first |
| `would-overwrite` | `init --write` over a different configuration | read the preview, then pass `--force` |
| `"error": "usage"`, "… is not inside a Git repository" | run outside a repository | `cd` into the repository |
| `not-available` | `@comforge/knowledge` is not installed next to the CLI | `npm install --save-dev --save-exact @comforge/knowledge` |
| the MCP server exits 2: "has no comforge.config.json on its base branch" | the configuration is not on the fetched `origin/<base>` | commit and push it, then `git fetch` |
| `authorization-required` | `security.authorization` is not set on the base branch | an owner decision ([authorization](../security/authorization-and-trust.md)) |

Exit and error codes: [errors](../reference/errors.md#cli-error-codes).

## What this took on a clean machine

These are recorded measurements, each with its date and versions. Not measured: how long a
person takes to read this page or choose an authorization mode.

Recorded on 2026-12-08 in a new repository, with the published `@comforge/cli` 0.18.2,
`@comforge/knowledge` 0.1.2 and `@comforge/mcp` 0.12.2, Node.js 26.3 and npm 11.16 with an
empty cache, on macOS. A local bare repository stood in for GitHub.

| | |
|---|---|
| Install (cli + knowledge, then mcp) | 2.7 s and 1.5 s; 6 packages and 10 MB in `node_modules`, then 101 packages and 29 MB |
| First search, index included | 0.7 s |
| Steps 1 to 5 as written, in a new directory with its own empty cache | 6.4 s in all (install 3.0 s, first search 0.9 s); `init` detected `acme/widgets` from the `origin` URL |
| Install, search, `init --write` and `agent install --write` again in a second new repository, with its own empty cache | 3.1 s in all (install 1.4 s, search 0.8 s); with no `origin` remote, `init` exited 1 and wrote nothing |
| Written by hand | nothing: with a GitHub `origin` URL, `init --write` detected the owner, name, base branch and test command |
| Generated | `comforge.config.json` (32 lines), four `SKILL.md` files (58 lines), `.mcp.json` (18 lines) |
| MCP server before the configuration was on the base branch | refused, exit 2: "has no comforge.config.json on its base branch" |
| MCP server after it was | started read-only with four tools: `comforge_capabilities` and three knowledge tools |
| `doctor` with no token set | `lifecycle.ready: false`, two blockers: the credential and the authorization mode |

Recorded on 2026-12-02 with `@comforge/cli` 0.14.1, `@comforge/knowledge` 0.1.0 and
`@comforge/mcp` 0.9.5, Node.js 26.3 and npm 11.16 with an empty cache, on macOS. A local bare
repository stood in for GitHub.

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

## Upgrades, rollback and credentials

- **Pin exact versions** and run the installed executables.
- **Upgrade** with `comforge consumer update`. It reads the new release back against its public
  Git release (integrity, files, provenance) before installing it, and restores everything on
  failure. `--rollback` goes back the same way
  ([recipe 14](../recipes/14-consumer-verify-and-update.md)).
- **Undo the read-only setup:** uninstall the packages and delete `.comforge/`; remove
  `comforge.config.json`, `.claude/skills/comforge-*` and `.mcp.json` if you created them.
- **Credentials stay yours.** Comforge reads the configured one per process, never stores it and
  never hands it to an agent. Set it only where GitHub commands run.
- **Without Comforge** everything here is plain Git, GitHub and your own test commands. An agent
  that can't reach Comforge falls back to its own search, reads and Git.

## Next steps

- [Set up your agent](../integrations/README.md): Claude Code, Codex, OpenCode, Cursor or any MCP
  client.
- [Run an initiative test-first](../guides/run-test-first.md): turn on the opt-in TDD policy for a
  repository or one task.
- [Search your repository's decisions](../guides/find-decisions.md) in depth, and
  [run the MCP server](quickstart-mcp.md) with the profile and tool set a task needs.
- Reference: [configuration](../reference/configuration.md), [CLI](../reference/cli.md),
  [which interface to use](../reference/tool-selection.md).
- The end-to-end scripts CI runs: [recipe 12](../recipes/12-knowledge-retrieval.md) (search),
  [recipe 15](../recipes/15-agent-setup-and-compact-reads.md) (agent setup) and
  [recipe 1](../recipes/01-first-governed-initiative.md) (governed changes, against a local
  synthetic GitHub; not run against github.com for this page). Remote HTTP MCP:
  [recipe 17](../recipes/17-remote-http-mcp.md).
