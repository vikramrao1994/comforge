# Recipe 17 — host Comforge as a remote MCP server over Streamable HTTP

<!-- recipe: {"world": "github"} -->

> **Concept:** [host services](../concepts/host-services.md) explains the model. No separate guide covers this task yet, so this page is both the walk-through and the script CI runs for it.

Serve Comforge to agent clients that are not on the repository's machine: ChatGPT-style
connectors, cloud agents, or a team's shared endpoint. `createHttpHandler` (`@comforge/mcp`) is a
web-standard `Request → Response` handler. You mount it in your own server, and your server
authenticates every request. This recipe runs a real HTTP listener and covers:
- two principals with different tools and repositories;
- one repository served from a checkout;
- one served **without a checkout**, from GitHub only.

`@comforge/cli` 0.19.0 and `@comforge/mcp` 0.13.0 (published).

**What the handler does and what your host does.**

| `createHttpHandler` | Your host |
|---|---|
| MCP over Streamable HTTP, per-principal sessions, `Host` and `Origin` allowlists, profile checks on every call, rate and session limits | **authentication** (OAuth, a session, mTLS: Comforge ships no identity provider) and mapping each identity to a principal |
| the principal's **repository allowlist** and **profiles**, so each principal sees only its tools and repositories | **credential custody**: the GitHub token is read by your code, per call, and never returned to a client |
| refusing executing tools unless you supply an `IsolationProvider` | **isolation** of anything that runs repository commands, TLS, and limits across instances |
| verifying a checkout-free repository's configuration bytes against GitHub | supplying that configuration (`trustedConfig`): the base head and its `comforge.config.json` |

**Prerequisites:** Node.js ≥ 22.18 or Bun ≥ 1.4, and
`npm install --save-exact @comforge/cli @comforge/mcp`. Each repository you serve needs
`comforge.config.json` on its base branch.

**How this page is tested.** CI runs every `sh` block in a throwaway clone of `acme/widgets`
whose GitHub is a local synthetic server, under Node.js and Bun. The client is the official MCP
TypeScript SDK, standing in for a remote agent client.

## In TypeScript

The handler in your own server, with your authentication deciding the principal: the complete
project is [`examples/typescript/mcp-host`](../../examples/typescript/mcp-host/) (`@comforge/mcp`
0.13.0, `@comforge/cli` 0.19.0, `@comforge/knowledge` 0.1.2; Node.js ≥ 22.18 or Bun ≥ 1.4; CI
installs it from npm and runs it on both). It answers in-process, without opening a port.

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

**The numbered steps below** run a real HTTP listener and a remote client from the shell. CI runs
them exactly as written against the published packages. They are a reproducibility test, not the
integration code to copy.

## 1. A configured repository with an open pull request

```sh recipe
cat > comforge.config.json <<EOF
{
  "schema": "comforge-config/v1",
  "repository": { "owner": "acme", "name": "widgets", "baseBranch": "main", "remote": "origin",
                  "apiOrigin": "$COMFORGE_API_ORIGIN" },
  "validation": { "commands": [{ "name": "test", "run": ["true"] }] },
  "specification": { "required": true, "digestScheme": "acme-spec/v1", "markerNamespace": "acme-spec",
                     "publisherName": "Acme Specs", "publishToolName": "acme_create_issue" },
  "completion": { "scheme": "acme-completion/v1", "markerNamespace": "acme-lifecycle",
                  "runner": { "id": "my-agent", "label": "my agent" } },
  "security": { "capabilities": ["pulls:create", "pulls:update", "issues:comment", "issues:create"],
                "credentials": { "source": "env", "variable": "ACME_TOKEN" },
                "authorization": { "mode": "operator" } }
}
EOF
git add comforge.config.json && git commit -qm "chore: configure comforge" && git push -q origin main
printf 'Add a reporter.\n' > spec.md
comforge spec publish ACME-171 --title "ACME-171 — reporter" --body-file spec.md --execute --json > spec.json
comforge start ACME-171 --issue "$(node -p 'require("./spec.json").issueNumber')" --json > start.json
( cd "$(node -p 'require("./start.json").checkout')" && echo reporter > reporter.txt && git add . && git commit -qm $'feat: reporter\n\nTicket: ACME-171' )
comforge verify ACME-171 --json --summary > /dev/null
comforge publish ACME-171 --title "Reporter" --execute --json > published.json
PR=$(node -p 'require("./published.json").pullRequest.number')
```

## 2. The host: one handler, two repositories, two principals

```sh recipe
cat > "$WORK/server.mjs" <<'EOF'
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { defaultRuntime } from "@comforge/cli";
import { createHttpHandler } from "@comforge/mcp";

const root = process.cwd();
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
// The host's own identity layer. Here: two static bearer tokens. In production: your OAuth
// access-token verification or session lookup, never a header a client could forge.
const PRINCIPALS = {
  "Bearer reader-token": { id: "reader", profiles: ["read-only"], repositories: ["widgets"] },
  "Bearer reviewer-token": { id: "reviewer", profiles: ["read-only", "reviewer"], repositories: ["widgets", "widgets-remote"] },
};

const server = createServer();
server.listen(0, "127.0.0.1", () => {
  const port = server.address().port;
  const handler = createHttpHandler({
    // Served from a checkout: initiative state, context routing, evidence reads.
    repositories: [{ id: "widgets", root, owner: "acme", name: "widgets" }],
    // Served without a checkout: GitHub evidence reads only, under the host's credential.
    remoteRepositories: [{ id: "widgets-remote", owner: "acme", name: "widgets" }],
    remote: {
      trustedConfig: async () => ({
        revision: git("rev-parse", "origin/main"),
        text: execFileSync("git", ["show", "origin/main:comforge.config.json"], { cwd: root, encoding: "utf8" }),
        observedAt: Date.now(),
      }),
      credentials: () => process.env.ACME_TOKEN ?? "",
      configMaxAgeMs: 600_000,
      // This recipe only: send the checkout-free reads to the local synthetic GitHub. Checkout-free
      // reads go to api.github.com; a GitHub Enterprise host routes them with its own fetchImpl.
      fetchImpl: (url, init) => fetch(String(url).replace("https://api.github.com", process.env.COMFORGE_API_ORIGIN), init),
    },
    host: { runtime: (binding) => ({ ...defaultRuntime(), cwd: binding.root }) },
    authenticate: (request) => PRINCIPALS[request.headers.get("authorization") ?? ""] ?? null,
    allowedHosts: [`127.0.0.1:${port}`],
    allowedOrigins: [],
    compactDiscovery: true,
  });
  // A minimal node:http adapter; a Fetch-native server (Bun.serve, Deno, Next.js routes) passes
  // its Request straight to handler.handle.
  server.on("request", async (req, res) => {
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Readable.toWeb(req);
    const response = await handler.handle(new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method, headers: req.headers, body, duplex: "half",
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) for await (const chunk of response.body) res.write(chunk);
    res.end();
  });
  console.log(JSON.stringify({ url: `http://127.0.0.1:${port}/mcp` }));
});
EOF
node "$WORK/server.mjs" > server.out 2> server.err &
SERVER=$!
for i in $(seq 1 50); do [ -s server.out ] && break; sleep 0.2; done
MCP_URL=$(node -p 'JSON.parse(require("fs").readFileSync("server.out","utf8")).url')
echo "{\"listening\": \"$MCP_URL\"}"
```
<!-- recipe-expect: {"stdout": "/mcp"} -->

## 3. Connect as a remote client

A remote client needs only the URL and its credential. An MCP client configuration that supports
remote servers takes the same two things:

```json
{ "mcpServers": { "comforge": { "type": "http", "url": "https://mcp.example.com/mcp",
  "headers": { "Authorization": "Bearer <access token issued by your identity provider>" } } } }
```

```sh recipe
cat > "$WORK/client.mjs" <<'EOF'
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [url, token, pr] = process.argv.slice(2);
const client = new Client({ name: "remote-agent", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
const tools = (await client.listTools()).tools.map((t) => t.name);
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args });
  return r.isError ? { error: JSON.parse(r.content[0].text).code ?? "error" } : { ok: r.structuredContent.ok };
};
console.log(JSON.stringify({
  tools: tools.length,
  canReview: tools.includes("comforge_publish_review"),
  canExecute: tools.includes("comforge_start") || tools.includes("comforge_deliver"),
  status: await call("comforge_status", { repository: "widgets" }),
  remotePr: await call("comforge_pr", { repository: "widgets-remote", number: Number(pr) }),
  remoteStatus: await call("comforge_status", { repository: "widgets-remote" }),
}));
await client.close();
EOF
node "$WORK/client.mjs" "$MCP_URL" reviewer-token "$PR"
```
<!-- recipe-expect: {"json": {"canReview": true, "canExecute": false, "status.ok": true, "remotePr.ok": true, "remoteStatus.error": "checkout-required"}} -->

The reviewer principal:
- reads initiative state from the checkout-backed repository;
- reads the pull request from the checkout-free one, through GitHub, with the host's credential;
- may publish advisory reviews;
- cannot start or deliver anything: without an `IsolationProvider` from the host, no executing
  tool is listed at all.

On a checkout-free repository, everything except the GitHub evidence reads refuses with
`checkout-required`.

```sh recipe
node "$WORK/client.mjs" "$MCP_URL" reader-token "$PR"
```
<!-- recipe-expect: {"json": {"canReview": false, "status.ok": true, "remotePr.error": "unknown-repository"}} -->

The reader principal has the `read-only` profile and only `widgets` on its allowlist. It sees no
review tool, and the other repository does not exist for it.

```sh recipe
curl -s -o /dev/null -w '{"anonymous": %{http_code}}\n' -X POST -H 'content-type: application/json' --data '{}' "$MCP_URL"
kill "$SERVER"
```
<!-- recipe-expect: {"json": {"anonymous": 401}} -->

## In production

- **Authentication** is yours: verify an OAuth 2.1 access token, a session or a client
  certificate in `authenticate`, and return `null` for anything else. Comforge does not issue
  tokens and has no user store.
- **TLS and proxies.** Terminate TLS in front of the handler. Keep `allowedHosts` and
  `allowedOrigins` to your public names, because the handler never reads `X-Forwarded-*`.
- **Many instances.** Sessions and limits are per process, so use sticky sessions or one
  instance per limit domain.
- **Governed publications without a checkout.** `remote.governance` lets a principal publish
  specifications, advisory reviews and discussion comments for checkout-free repositories, under
  your per-command write credential and durable operation store (operator-mode repositories
  only). See the [MCP reference](../reference/mcp.md#repositories-without-a-checkout).
- **Knowledge without a checkout.** Pass a `knowledge` host built from verified
  `@comforge/knowledge` bundles ([engineering knowledge](../concepts/engineering-knowledge.md)).
- **Composing into an existing MCP server.** `registerComforgeTools(server, options)` adds the
  same tools to a server you already run ([`@comforge/mcp`](../../packages/mcp/README.md)).

**A deployment that does this today.** The reference consumer is a private Next.js application.
It serves its own MCP endpoint over Streamable HTTP and:
- authenticates with its own OAuth 2.1 flow or its owner session;
- builds the published `createComforgeMcpServer` per principal and composes it into the
  application's MCP server;
- serves several checkout-free repositories from a registry, each with its own read credential;
- answers knowledge from verified bundles;
- records governed publications in its own SQLite operation store;
- keeps the endpoint off until a feature flag turns it on.

No endpoint, credential or configuration of that deployment is published here.

## Errors

| Code or status | Cause |
|---|---|
| HTTP 401 | `authenticate` returned no principal (also for session reuse and the SSE `GET`) |
| HTTP 403 | the `Host` or `Origin` header is not on its allowlist |
| `unknown-repository` | the repository is not on this principal's allowlist |
| `checkout-required` | a tool other than the GitHub evidence reads, on a checkout-free repository |
| `config-stale`, `config-mismatch`, `config-missing` | the host's `trustedConfig` is too old, differs from GitHub's bytes at that revision, or failed |

## Side effects, security, cleanup

- **Writes:** step 1 publishes one pull request on the synthetic GitHub. The server only reads.
- **Security:** never expose the handler without `authenticate`. Never take a principal's
  identity, repositories or profiles from a request field. Tool results are untrusted data for
  the client's model.
- **Cleanup:** stop the server; nothing else is left behind.
