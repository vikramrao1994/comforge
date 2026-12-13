/**
 * `bun tooling/apps/viewHost.ts [--port 8796]` — a reproducible MCP Apps host for the review
 * dashboard, credential-free and offline. Prints one JSON line with the URL once it is ready.
 *
 * A real @comforge/mcp server (checkout-free repository `widgets`, read-only and publisher
 * profiles, `apps: { reviewDashboard: true }`) over synthetic GitHub: pull request, check runs and
 * files from @comforge/github's fake, published artifacts and the thread's comments from
 * @comforge/artifacts' fake (one routing fetch in front of both). Advisory reviews are configured
 * but none is published: the two fakes keep separate comment threads. The pull request title and an artifact carry hostile content.
 * The browser page (hostPage.ts, the official AppBridge) reads the View from the server's
 * `ui://` resource, renders it sandboxed, and its tool calls come back to `/call` (same origin, the
 * View's four reads only), which calls the comforge server through an MCP client.
 *
 * Used for the View's screenshots and accessibility checks (docs/reports/mcp-modernization-001.md);
 * open the URL yourself to look at it.
 */
import { createServer } from "node:http";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { serveStdio as serveSdkStdio } from "@modelcontextprotocol/server/stdio";
import { build } from "esbuild";
import { createFakeGitHub } from "../../packages/github/test/fakeGitHub.ts";
import { createComforgeMcpServer, REVIEW_DASHBOARD_URI } from "../../packages/mcp/src/index.ts";

const port = Number(process.argv[process.argv.indexOf("--port") + 1] || 8796);
const REVISION = "e".repeat(40);
const NOW = Date.parse("2026-12-13T12:00:00Z");
const SHA = "3f9a1c5e7b2d4f6081a3c5e7092b4d6f8a1c3e5b";

// Pull request, checks and files.
const github = createFakeGitHub({ repo: "widgets", token: undefined, requireToken: false });
const pr = github.seedPull("agent/acme-42", SHA, {
  title: 'Render the export dialog <img src=x onerror="alert(document.domain)">',
});
github.readOverrides.push((p) =>
  p === `/repos/acme/widgets/commits/${SHA}/check-runs`
    ? Response.json({
        total_count: 5,
        check_runs: [
          ["lint", "completed", "success"],
          ["typecheck", "completed", "success"],
          ["unit", "completed", "success"],
          ["e2e (webkit)", "completed", "skipped"],
          ["e2e (chromium)", "in_progress", null],
        ].map(([name, status, conclusion], i) => ({
          id: i + 1,
          head_sha: SHA,
          app: { slug: "ci" },
          name,
          status,
          conclusion,
        })),
      })
    : p === `/repos/acme/widgets/pulls/${pr.number}/files`
      ? Response.json([
          {
            filename: "src/export/dialog.ts",
            status: "modified",
            additions: 48,
            deletions: 12,
            changes: 60,
          },
          {
            filename: "src/export/format.ts",
            status: "added",
            additions: 31,
            deletions: 0,
            changes: 31,
          },
          {
            filename: "test/export.test.ts",
            status: "modified",
            additions: 22,
            deletions: 3,
            changes: 25,
          },
        ])
      : undefined,
);

// Artifacts on the same pull request. The fake is type-checked by its own package, not here.
const artifactsFake = path.join(import.meta.dir, "../../packages/artifacts/test/fakeGitHub.ts");
const { createFakeGitHub: createArtifactGitHub } = (await import(artifactsFake)) as {
  // biome-ignore lint/suspicious/noExplicitAny: a test fake, typed by its package
  createFakeGitHub: () => any;
};
const artifacts = createArtifactGitHub();
const repo = artifacts.repo("acme/widgets", "bot");
artifacts.issue(repo, pr.number, "alice", "Export dialog.");
const config = {
  schema: "comforge-config/v1",
  repository: { owner: "acme", name: "widgets", baseBranch: "main", remote: "origin" },
  validation: { commands: [{ name: "check", run: ["true"] }] },
  review: {
    reviewScheme: "acme-review/v1",
    markerNamespace: "acme-review",
    publisherName: "Acme Reviews",
    publishToolName: "acme_review",
    trustedAuthors: ["acme-writer[bot]"],
  },
  security: {
    credentials: { source: "env", variable: "ACME_TOKEN" },
    authorization: { mode: "operator" },
    capabilities: ["issues:comment", "artifacts:write"],
  },
};
const configText = `${JSON.stringify(config)}\n`;
const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname === "/user") return Response.json({ login: "bot" });
  if (url.pathname === "/repos/acme/widgets/contents/comforge.config.json") {
    const body = Buffer.from(configText);
    return Response.json({
      type: "file",
      path: "comforge.config.json",
      size: body.byteLength,
      encoding: "base64",
      content: body.toString("base64"),
      sha: "1".repeat(40),
    });
  }
  const toGithub =
    url.pathname === `/repos/acme/widgets/pulls/${pr.number}` ||
    url.pathname.startsWith(`/repos/acme/widgets/pulls/${pr.number}/files`) ||
    url.pathname.includes("/check-runs") ||
    url.pathname.endsWith("/reviews");
  // The artifacts fake answers reads only with manual redirects, as @comforge/artifacts sends.
  return toGithub
    ? github.fetchImpl(input as never, init)
    : artifacts.fetchImpl(input as never, { ...init, redirect: "manual" });
}) as typeof fetch;

const options = {
  repositories: [],
  remoteRepositories: [{ id: "widgets", owner: "acme", name: "widgets" }],
  remote: {
    trustedConfig: () => ({ revision: REVISION, text: configText, observedAt: NOW - 1000 }),
    credentials: () => repo.token,
    fetchImpl,
    now: () => NOW,
    governance: () => ({
      credentials: () => repo.token,
      operations: {
        get: async () => null,
        create: async () => true,
        replace: async () => true,
      } as never,
      authorize: () => ({ allow: true as const, authority: "view-host" }),
    }),
  },
  host: {
    runtime: () => {
      throw new Error("no runtime without a checkout");
    },
  },
  principal: {
    id: "reviewer",
    profiles: ["read-only", "reviewer", "publisher"],
    repositories: ["widgets"],
  },
  transport: "http" as const,
  apps: { reviewDashboard: true },
};

const [a, b] = InMemoryTransport.createLinkedPair();
serveSdkStdio(() => createComforgeMcpServer(options as never), { transport: a });
const client = new Client({ name: "view-host", version: "1" });
await client.connect(b);

// An image, a Markdown note with active content, and a file with no preview.
const png = (() => {
  // A 160×90 RGB image: a slate field with a blue band, so the preview is visible.
  const [w, h] = [160, 90];
  const rows: number[] = [];
  for (let y = 0; y < h; y++) {
    rows.push(0);
    for (let x = 0; x < w; x++)
      rows.push(
        ...(y > 30 && y < 60 ? [30, 64, 175] : x % 20 < 10 ? [226, 232, 240] : [203, 213, 225]),
      );
  }
  const crc = (b: Buffer) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
})();
const attached = await client.callTool({
  name: "comforge_artifacts_attach",
  arguments: {
    repository: "widgets",
    pr: pr.number,
    purpose: "evidence",
    execute: true,
    files: [
      { filename: "dialog-mock.png", contentBase64: png.toString("base64") },
      { filename: "review-notes.md", text: "# Notes\n\n<script>alert(1)</script>\nAll good.\n" },
      { filename: "trace.bin", contentBase64: Buffer.from([0, 1, 2, 3]).toString("base64") },
    ],
  },
});
if (attached.isError) throw new Error(`attach failed: ${JSON.stringify(attached.content)}`);

const page = await build({
  entryPoints: [path.join(import.meta.dir, "hostPage.ts")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  target: "es2022",
  logLevel: "silent",
});
const hostHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Comforge View host</title><style>body{margin:0;padding:16px}</style></head><body><script type="module">${page.outputFiles[0]?.text.replaceAll("</script", "<\\/script")}</script></body></html>`;

createServer(async (req, res) => {
  if (req.url === "/view") {
    const read = await client.readResource({ uri: REVIEW_DASHBOARD_URI });
    res.writeHead(200, { "content-type": "text/html" });
    res.end((read.contents[0] as { text: string }).text);
    return;
  }
  if (req.url === "/call" && req.method === "POST") {
    // Same origin only, and only the reads the View makes: a page elsewhere cannot drive this.
    const origin = req.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${port}`) {
      res.writeHead(403);
      res.end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const { name, arguments: args } = JSON.parse(body) as { name: string; arguments: unknown };
    const reads = [
      "comforge_pr",
      "comforge_reviews",
      "comforge_artifacts",
      "comforge_artifact_content",
    ];
    if (!reads.includes(name)) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ isError: true, content: [{ type: "text", text: "{}" }] }));
      return;
    }
    try {
      const result = await client.callTool({ name, arguments: args as Record<string, unknown> });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          isError: true,
          content: [{ type: "text", text: JSON.stringify({ message: (error as Error).message }) }],
        }),
      );
    }
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(hostHtml);
}).listen(port, "127.0.0.1", () =>
  console.log(JSON.stringify({ ready: true, url: `http://127.0.0.1:${port}/?pr=${pr.number}` })),
);
