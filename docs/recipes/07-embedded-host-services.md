# Recipe 7 — embed the lifecycle and host services in your own program

<!-- recipe: {"world": "github"} -->

> **Concept:** [host services](../concepts/host-services.md) explains the model. No separate guide covers this task yet, so this page is both the walk-through and the script CI runs for it.

An application that already has its own server, sessions and storage can call Comforge in
process, without a subprocess or a loopback call:

- **`createLifecycleServices`** (`@comforge/cli`): every lifecycle command as a function
  returning `{ ok: true, value, exit }` or `{ ok: false, error: { code, message, detail, exit } }`,
  with every dependency injected.
- **`createEngineeringHost`** (`@comforge/mcp/host`): exact-commit, complete-or-refuse GitHub
  evidence reads, advisory-review reads and trusted-configuration reads, read-only unless the
  host injects `writes`.

Both are published; this page is tested with `@comforge/cli` 0.18.3 and `@comforge/mcp` 0.12.3. The example is TypeScript,
run directly by Node.js ≥ 22.18 (type stripping) or Bun.

**How this page is tested.** CI runs every `sh` block in a throwaway clone of `acme/widgets`
whose GitHub is a local synthetic server; the program's transport points at it through
`COMFORGE_API_ORIGIN`.

## In TypeScript: serve the MCP tools from your own server

The complete project is [`examples/typescript/mcp-host`](../../examples/typescript/mcp-host/) (`@comforge/mcp` 0.12.3, `@comforge/cli` 0.18.3, `@comforge/knowledge` 0.1.2; Node.js ≥ 22.18 or Bun ≥ 1.4; CI installs it from npm and runs it on both).
Your server authenticates the caller and decides its principal; the handler serves only the tools
that principal may use:

<!-- snippet: examples/typescript/mcp-host/src/host.ts#host -->
```ts [src/host.ts]
import { defaultRuntime } from "@comforge/cli";
import { createCheckoutKnowledge, createHttpHandler, type Principal } from "@comforge/mcp";

export async function createMcpHost(root: string) {
  // The repositories this server serves: allowlisted ids, never a path a caller sends.
  const repositories = [{ id: "widgets", root, owner: "acme", name: "widgets" }];
  const runtime = () => ({ ...defaultRuntime(), cwd: root });
  // Lexical knowledge search over the committed Markdown (needs @comforge/knowledge installed).
  const knowledge = await createCheckoutKnowledge({ repositories, runtime });

  // Your identity layer. Here: one static token. In production: verify an OAuth access token or
  // a session, and return null for anything else (the handler then answers 401).
  const principals: Record<string, Principal> = {
    "Bearer reader-token": { id: "reader", profiles: ["read-only"], repositories: ["widgets"] },
  };

  const handler = createHttpHandler({
    repositories,
    host: { runtime },
    ...(knowledge ? { knowledge } : {}),
    authenticate: (request) => principals[request.headers.get("authorization") ?? ""] ?? null,
    allowedHosts: ["mcp.acme.example"], // exact Host values; X-Forwarded-* is never read
    allowedOrigins: [],
  });
  return {
    handle: (request: Request) => handler.handle(request),
    async close() {
      await handler.close();
      knowledge?.close();
    },
  };
}
```

<!-- snippet: examples/typescript/mcp-host/src/main.ts#agent -->
```ts [src/main.ts]
const agent = await connect(host.handle, "reader-token");
const tools = await agent.listTools();
const executing = tools.filter((t) => EXECUTING.includes(t));
console.log(`reader discovers ${tools.length} tools, ${executing.length} that execute`);

const search = await agent.callTool("comforge_knowledge_search", {
  repository: "widgets",
  query: "supplier feed timeouts",
});
const data = search.data as {
  untrusted: boolean;
  results: { document: { path: string; committed: boolean } }[];
};
for (const r of data.results)
  console.log(`  found ${r.document.path} (committed: ${r.document.committed})`);
console.log(`  results are marked untrusted evidence: ${data.untrusted}`);

const elsewhere = await agent.callTool("comforge_status", { repository: "gadgets" });
console.log(`status of a repository outside the allowlist: ${elsewhere.code}`);
```

The published MCP declarations reference the Fetch API types, so a Node-only `tsconfig.json` needs
`"lib": ["ES2022", "DOM"]`; the example's README says why.

**The numbered steps below** reproduce the flow from the shell. CI runs them exactly as written against the published packages. They are a reproducibility test, not the integration code to copy.

## 1. A repository with one delivered pull request

```sh recipe
cat > Makefile <<'EOF'
test:
	@echo "tests pass"
EOF
cat > comforge.config.json <<EOF
{
  "schema": "comforge-config/v1",
  "repository": { "owner": "acme", "name": "widgets", "baseBranch": "main", "remote": "origin",
                  "apiOrigin": "$COMFORGE_API_ORIGIN" },
  "validation": { "commands": [{ "name": "test", "run": ["make", "test"] }] },
  "specification": { "required": true, "digestScheme": "acme-spec/v1", "markerNamespace": "acme-spec",
                     "publisherName": "Acme Specs", "publishToolName": "acme_create_issue" },
  "completion": { "scheme": "acme-completion/v1", "markerNamespace": "acme-lifecycle",
                  "runner": { "id": "my-agent", "label": "my agent" } },
  "security": { "capabilities": ["pulls:create", "pulls:update", "issues:comment", "issues:create"],
                "credentials": { "source": "env", "variable": "ACME_TOKEN" },
                "authorization": { "mode": "operator" } }
}
EOF
git add Makefile comforge.config.json && git commit -qm "chore: configure comforge" && git push -q origin main
printf 'Add a reporter.\n' > spec.md
comforge spec publish ACME-701 --title "ACME-701 — reporter" --body-file spec.md --execute --json > spec.json
ISSUE=$(node -p 'require("./spec.json").issueNumber')
comforge start ACME-701 --issue "$ISSUE" --json > start.json
CHECKOUT=$(node -p 'require("./start.json").checkout')
( cd "$CHECKOUT" && echo reporter > reporter.txt && git add . && git commit -qm $'feat: reporter\n\nTicket: ACME-701' )
comforge verify ACME-701 --json --summary
comforge publish ACME-701 --title "Reporter" --execute --json > published.json
PR=$(node -p 'require("./published.json").pullRequest.number')
```

## 2. The embedding program

```sh recipe
cat > "$WORK/host.ts" <<'EOF'
import { execFileSync } from "node:child_process";
import path from "node:path";
import { createLifecycleServices, defaultRuntime } from "@comforge/cli";
import { createEngineeringHost, fetchTransport } from "@comforge/mcp/host";

const root = process.cwd();
const commonDir = path.resolve(root, execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim());

// Trusted host wiring: only this program supplies the runtime and the repository.
const lifecycle = createLifecycleServices({ runtime: { ...defaultRuntime(), cwd: root }, repository: { root, commonDir } });
const status = await lifecycle.status({ id: "ACME-701" });
if (!status.ok) throw new Error(`${status.error.code}: ${status.error.message}`);

// Read-only host services: the host owns the token and the transport.
const host = createEngineeringHost({
  repository: { owner: "acme", name: "widgets" },
  transport: fetchTransport({ token: () => process.env.ACME_TOKEN ?? "", apiOrigin: process.env.COMFORGE_API_ORIGIN }),
});
const pr = await host.evidence.getPullRequest(Number(process.argv[2]));

console.log(JSON.stringify({
  initiative: status.value,
  pullRequest: { number: pr.number, state: pr.state, head: pr.head.sha },
}));
EOF
node "$WORK/host.ts" "$PR"
```
<!-- recipe-expect: {"json": {"pullRequest.state": "open", "initiative.initiative": "ACME-701", "initiative.stage": "published"}} -->

**Expected:** one JSON line with the initiative's local record and the pull request read from
GitHub at its exact head.

## What the host decides, and what callers never can

| Injected by the host | Never taken from a caller |
|---|---|
| `runtime`, `repository`, credentials, stores, `signal` (`createLifecycleServices`) | a request's ids and titles are parsed like command-line input; an `authorized` field is removed |
| `repository`, `transport`, optional `writes` (`createEngineeringHost`) | without `writes`, every write refuses with `capability-denied` before a request exists |

Authorization still comes from the trusted configuration on the base branch. See
[host services](../concepts/host-services.md) and the
[API inventory](../reference/inventory/api.md).

## Errors, side effects, cleanup

| Code | Cause |
|---|---|
| `not-found` | no local state for that initiative, or no such pull request |
| `HostServiceError` `capability-denied` | a write on a read-only host |

- **Writes:** step 1 publishes one pull request; the program itself only reads.
- **Security:** the token is read per call from the host's own provider and never returned.
- **Cleanup:** none for the program; close or merge the pull request as usual.
