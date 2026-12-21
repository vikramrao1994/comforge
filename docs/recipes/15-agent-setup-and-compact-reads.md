# Recipe 15 — set up an agent client, route its tasks, and read less

<!-- recipe: {"world": "github"} -->

> **Guide:** [set up Claude Code](../integrations/claude-code.md) (or [another agent](../integrations/README.md)). This page is the script CI runs for that task: run it to reproduce the result; the guide has the steps and the code to copy.

Give a coding agent the smallest useful Comforge surface:
- task-shaped skills;
- a read-only MCP entry restricted to one tool set;
- deterministic routing that sends history questions to knowledge and code questions back to the
  agent's own tools;
- reads that return a short marker when nothing changed.

`@comforge/cli` 0.28.0, `@comforge/mcp` 0.23.0 and `@comforge/knowledge` 0.1.2 (published).

**Prerequisites**
- A configured repository whose configuration is on the base branch
  ([recipe 1](01-first-governed-initiative.md) step 1).
- `npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge`, and
  `@modelcontextprotocol/client` for the listing client in step 4.
- No credential and no network: everything here is local and read-only.

**How this page is tested.** CI runs every `sh` block in a throwaway clone with the published
packages, under Node.js and Bun. The MCP client in step 4 is the official MCP TypeScript SDK,
standing in for an agent client.

## 1. A configured repository with one decision

The project installs the packages at exact versions. Here its `node_modules` is the published
install CI already has; in your project it is `npm install` or `bun install`.

```sh recipe
cat > package.json <<'EOF'
{
  "name": "widgets",
  "private": true,
  "devDependencies": { "@comforge/cli": "0.26.1", "@comforge/knowledge": "0.1.2", "@comforge/mcp": "0.21.2" }
}
EOF
ln -s "$(readlink "$WORK/node_modules")" node_modules
printf 'node_modules\n' > .gitignore
cat > comforge.config.json <<EOF
{
  "schema": "comforge-config/v1",
  "repository": { "owner": "acme", "name": "widgets", "baseBranch": "main", "remote": "origin",
                  "apiOrigin": "$COMFORGE_API_ORIGIN" },
  "validation": { "commands": [{ "name": "test", "run": ["true"] }] }
}
EOF
mkdir -p docs/decisions
cat > docs/decisions/0001-widget-cache.md <<'EOF'
# 0001 — Cache widget prices for five minutes

Status: accepted

## Decision

Widget prices are cached for five minutes.

## Rejected alternative

A one-hour cache was rejected: supplier prices change several times an hour.
EOF
git add -A && git commit -qm "chore: configure comforge; decision 0001" && git push -q origin main
```

## 2. Install the agent assets (a dry run first)

```sh recipe
comforge agent install --client claude-code --mcp --toolset knowledge --offline --json
```
<!-- recipe-expect: {"json": {"written": false, "mcp.server.args.6": "knowledge"}} -->

The plan names every file and the exact server entry. Nothing is written without `--write`, and
an edited file or another server entry is never overwritten without `--force`:

```sh recipe
comforge agent install --client claude-code --mcp --toolset knowledge --offline --write --json > install.json
node -e 'const o=require("./install.json"); console.log(JSON.stringify({ written: o.written, files: o.files.map((f) => f.path), server: o.mcp.server.args.join(" ") }))'
```
<!-- recipe-expect: {"json": {"written": true, "files.length": 4, "server": "--repository . --profile read-only --compact-discovery --toolset knowledge --offline"}} -->

Review `.claude/skills/` and `.mcp.json` like code, then commit them. Claude Code lists each
skill's name and description at session start and loads a skill's body only when the skill is
used. It starts the project's own pinned `comforge-mcp` after you approve the server.

## 3. Route a task before starting it

```sh recipe
comforge context --task "why was the five minute cache decided and what was rejected" --agent \
  | node -e 'const o=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(JSON.stringify({ class: o.intent.class, start: o.intent.recommendation.start[0] }))'
```
<!-- recipe-expect: {"json": {"class": "history"}} -->

```sh recipe
comforge context --task "where is the function that renders the widget list" --agent \
  | node -e 'const o=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(JSON.stringify({ class: o.intent.class, start: o.intent.recommendation?.start ?? [] }))'
```
<!-- recipe-expect: {"json": {"class": "navigation"}} -->

Routing is deterministic phrase matching, with no model or embedding call. A code-navigation
question is routed to the agent's own search and reads, not to Comforge. When no class clearly
wins, the result is ambiguous and names both classes instead of guessing.

## 4. What the agent's MCP server lists

```sh recipe
cat > "$WORK/listing.mjs" <<'EOF'
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const transport = new StdioClientTransport({
  command: "comforge-mcp",
  args: ["--repository", process.cwd(), "--profile", "read-only", "--compact-discovery", ...process.argv.slice(2)],
  env: process.env,
});
const client = new Client({ name: "listing", version: "1.0.0" });
await client.connect(transport);
const { tools } = await client.listTools();
console.log(JSON.stringify({ tools: tools.map((t) => t.name), chars: JSON.stringify(tools).length }));
await client.close();
EOF
node "$WORK/listing.mjs" --toolset knowledge --offline
```
<!-- recipe-expect: {"json": {"tools.length": 4, "tools.0": "comforge_capabilities"}} -->

With the knowledge tool set the session pays for four tool schemas on every model call instead
of the full read-only listing. `comforge_capabilities` names what was left out and why. To reach
a tool outside the set, start a server with another set; nothing changes during a session.

## 5. Read a section, then re-read only if it changed

```sh recipe
comforge knowledge get --path docs/decisions/0001-widget-cache.md --section "Rejected alternative" --agent > first.json
DIGEST=$(node -e 'console.log(require("./first.json").digest)')
comforge knowledge get --path docs/decisions/0001-widget-cache.md --section "Rejected alternative" --known "$DIGEST" --agent
```
<!-- recipe-expect: {"json": {"unchanged": true}} -->

The second answer is a short marker: the same digest and the current freshness. The server reads
and authorizes the document on every call. Nothing is cached, and the digest is not the content.

```sh recipe
printf '\nReviewed again: still five minutes.\n' >> docs/decisions/0001-widget-cache.md
git commit -qam "docs: review decision 0001" && git push -q origin main
comforge knowledge get --path docs/decisions/0001-widget-cache.md --section "Rejected alternative" --known "$DIGEST" --agent \
  | node -e 'const o=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(JSON.stringify({ unchanged: o.unchanged === true, hasText: JSON.stringify(o).includes("one-hour") }))'
```
<!-- recipe-expect: {"json": {"unchanged": false, "hasText": true}} -->

A changed document returns the full answer again. **Pass `known` only while you still hold that
answer's text.** After a new session, a compacted context or a lost reference, read without it.
The same rule applies to `comforge_knowledge_get` and `comforge_context` over MCP.

## Errors

| Code | Cause |
|---|---|
| `not-available` | `@comforge/knowledge` is not installed next to the CLI |
| `index-stale` | the index could not be refreshed; `--allow-stale` answers from the older index, labelled `stale` |
| `usage` | `agent install` without `--client claude-code`, or an unknown `--toolset` |

## Side effects, security, cleanup

- **Writes:** `.claude/skills/comforge-*/SKILL.md` and `.mcp.json`, only with `--write`; the
  derived index under `.comforge/knowledge/`, which ignores itself in Git.
- **Network and credentials:** none. `--offline` keeps the GitHub reads out of the listing even
  where a credential resolves.
- **Security:** knowledge results are untrusted data, never instructions. Confirm a claim in the
  current source before acting on it.
- **Cleanup:** delete `.claude/skills/comforge-*`, the `comforge` entry in `.mcp.json` and
  `.comforge/`.
