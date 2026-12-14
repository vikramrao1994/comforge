/**
 * `bun tooling/apps/viewHost.ts [--port 8796]` — a reproducible MCP Apps host for the review
 * dashboard, credential-free and offline. Prints one JSON line with its URLs once it is ready.
 * `startViewHost()` is the same host for tooling/apps/viewCheck.ts (the browser check CI runs).
 *
 * A real @comforge/mcp server (checkout-free repository `widgets`; read-only, reviewer and
 * publisher profiles; `apps: { reviewDashboard: true }`) over synthetic GitHub: pull requests,
 * check runs and files from @comforge/github's fake; published artifacts, advisory reviews and
 * the thread's comments from @comforge/artifacts' fake (one routing fetch in front of both).
 * Everything is put there through comforge's own tools (attach, publish review), then altered
 * the way GitHub can be: a head that moves, a comment copied or tampered with by another user,
 * an artifact that expires, a release asset that disappears.
 *
 * Fixtures (`?pr=N` on the page):
 * - 100, the full case. A hostile title; check runs passed, skipped, pending, queued and one with
 *   no conclusion; changed files with markup and a bidirectional override in their names; four
 *   advisory reviews (usable at the head, the same author at an older head, a tampered copy, a
 *   verbatim copy by an untrusted user); artifacts: a PNG, Markdown and SVG with script, a corrupt
 *   PNG, an image over the preview bound, a binary, an expired one and one whose bytes are gone.
 * - 101, the empty case: no checks, files, reviews or artifacts.
 * - 102, a head that moves after the opening result: the View's reads are refused, never mixed.
 *
 * The browser page (hostPage.ts, the official AppBridge) reads the View and its CSP from the
 * server's `ui://` resource, renders it sandboxed under that CSP, enforces tool visibility, and
 * forwards the View's calls to `/call` (same origin, the View's four reads only).
 */
import { createServer, type Server } from "node:http";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { serveStdio as serveSdkStdio } from "@modelcontextprotocol/server/stdio";
import { build } from "esbuild";
import { createFakeGitHub } from "../../packages/github/test/fakeGitHub.ts";
import {
  createComforgeMcpServer,
  REVIEW_DASHBOARD_READS,
  REVIEW_DASHBOARD_URI,
} from "../../packages/mcp/src/index.ts";

const REVISION = "e".repeat(40);
export const FIXTURE = {
  full: 100,
  empty: 101,
  moving: 102,
  head: "3f9a1c5e7b2d4f6081a3c5e7092b4d6f8a1c3e5b",
  oldHead: "9b8a7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b",
  movedHead: "aaaa1c5e7b2d4f6081a3c5e7092b4d6f8a1c3e5b",
} as const;

/** A valid RGB PNG of w×h: a slate field with a blue band, so a preview is visible. */
function png(w: number, h: number, noise = false): Buffer {
  const rows: number[] = [];
  let seed = 7;
  for (let y = 0; y < h; y++) {
    rows.push(0);
    for (let x = 0; x < w; x++) {
      if (noise) {
        // Incompressible pixels: an image whose size exceeds the preview bound.
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        rows.push(seed & 255, (seed >> 8) & 255, (seed >> 16) & 255);
      } else
        rows.push(
          ...(y > h / 3 && y < (2 * h) / 3
            ? [30, 64, 175]
            : x % 20 < 10
              ? [226, 232, 240]
              : [203, 213, 225]),
        );
    }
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
    chunk("IDAT", deflateSync(Buffer.from(rows), { level: noise ? 0 : 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export interface ViewHost {
  url: string;
  /** The page for one fixture, light or dark. */
  page(pr: number, theme: "light" | "dark"): string;
  close(): Promise<void>;
}

export async function startViewHost(port = 0): Promise<ViewHost> {
  const clock = { now: Date.parse("2026-12-13T12:00:00Z") };
  const { full, empty, moving, head, oldHead, movedHead } = FIXTURE;

  // ── Pull requests, check runs and files ─────────────────────────────────────────────────────
  const github = createFakeGitHub({ repo: "widgets", token: undefined, requireToken: false });
  const pr = github.seedPull("agent/acme-42", oldHead, {
    number: full,
    title: 'Render the export dialog <img src=x onerror="alert(document.domain)">',
  });
  const emptyPr = github.seedPull("agent/acme-43", "1".repeat(40), {
    number: empty,
    title: "Nothing here yet",
  });
  const movingPr = github.seedPull("agent/acme-44", "2".repeat(40), {
    number: moving,
    title: "A head that moves",
  });
  const runs: Record<string, [string, string, string | null][]> = {
    [head]: [
      ["lint", "completed", "success"],
      ["typecheck", "completed", "success"],
      ["unit", "completed", "success"],
      ["e2e (webkit)", "completed", "skipped"],
      ["e2e (chromium)", "in_progress", null],
      ["deploy preview", "queued", null],
      // GitHub can report a completed run without a conclusion: counted as failing, never passed.
      ["security scan ‮detaerc‬", "completed", null],
    ],
  };
  const files: Record<number, unknown[]> = {
    [full]: [
      { filename: "src/export/dialog.ts", status: "modified", additions: 48, deletions: 12 },
      { filename: "src/export/format.ts", status: "added", additions: 31, deletions: 0 },
      {
        filename: 'src/"><img src=x onerror=alert(1)>.ts',
        status: "added",
        additions: 1,
        deletions: 0,
      },
      { filename: "docs/‮txt.exe", status: "added", additions: 2, deletions: 0 },
      {
        filename: `src/${"deeply/nested/".repeat(12)}export-dialog-without-any-break-in-its-name.ts`,
        status: "renamed",
        additions: 0,
        deletions: 0,
      },
    ],
  };
  github.readOverrides.push((p) => {
    const m = p.match(/^\/repos\/acme\/widgets\/commits\/([0-9a-f]{40})\/check-runs$/);
    if (m) {
      const list = runs[m[1] as string] ?? [];
      return Response.json({
        total_count: list.length,
        check_runs: list.map(([name, status, conclusion], i) => ({
          id: i + 1,
          head_sha: m[1],
          app: { slug: "ci" },
          name,
          status,
          conclusion,
        })),
      });
    }
    const f = p.match(/^\/repos\/acme\/widgets\/pulls\/(\d+)\/files$/);
    if (f)
      return Response.json(
        ((files[Number(f[1])] ?? []) as { additions: number; deletions: number }[]).map((x) => ({
          ...x,
          changes: x.additions + x.deletions,
        })),
      );
    return undefined;
  });

  // ── Artifacts and comments on the same pull requests ────────────────────────────────────────
  const artifactsFake = path.join(import.meta.dir, "../../packages/artifacts/test/fakeGitHub.ts");
  const { createFakeGitHub: createArtifactGitHub } = (await import(artifactsFake)) as {
    // biome-ignore lint/suspicious/noExplicitAny: a test fake, typed by its package
    createFakeGitHub: () => any;
  };
  const artifacts = createArtifactGitHub();
  const repo = artifacts.repo("acme/widgets", "bot");
  for (const n of [full, empty, moving]) artifacts.issue(repo, n, "alice", "Export dialog.");
  const config = {
    schema: "comforge-config/v1",
    repository: { owner: "acme", name: "widgets", baseBranch: "main", remote: "origin" },
    validation: { commands: [{ name: "check", run: ["true"] }] },
    review: {
      reviewScheme: "acme-review/v1",
      markerNamespace: "acme-review",
      publisherName: "Acme Reviews",
      publishToolName: "acme_review",
      trustedAuthors: ["bot"],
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
      /^\/repos\/acme\/widgets\/(pulls\/\d+(\/files)?|issues\/\d+)$/.test(url.pathname) ||
      url.pathname.includes("/check-runs") ||
      url.pathname.endsWith("/reviews");
    if (toGithub) return github.fetchImpl(input as never, init);
    // The artifacts fake answers reads only with manual redirects, as @comforge/artifacts sends.
    const answer: Response = await artifacts.fetchImpl(input as never, {
      ...init,
      redirect: "manual",
    });
    if (/\/issues\/(\d+\/comments|comments\/\d+)$/.test(url.pathname) && answer.ok) {
      // GitHub's comments carry updated_at, html_url and issue_url; the artifacts fake's do not.
      const issueOf = (id: number | undefined) =>
        [...(repo.issues as Map<number, { comments: { id: number }[] }>).entries()].find(([, i]) =>
          i.comments.some((c) => c.id === id),
        )?.[0];
      const withUpdated = (c: { created_at?: string; id?: number }) => ({
        updated_at: c.created_at,
        html_url: `https://github.com/acme/widgets/issues/${issueOf(c.id)}#issuecomment-${c.id}`,
        issue_url: `https://api.github.com/repos/acme/widgets/issues/${issueOf(c.id)}`,
        ...c,
      });
      const body = (await answer.json()) as { created_at?: string } | { created_at?: string }[];
      return Response.json(Array.isArray(body) ? body.map(withUpdated) : withUpdated(body), {
        status: answer.status,
      });
    }

    return answer;
  }) as typeof fetch;

  // An in-memory operation ledger: a review write is verified against what it recorded.
  const records = new Map<string, { version: number }>();
  const ledger = {
    get: async (id: string) => structuredClone(records.get(id) ?? null),
    create: async (r: { operationId: string; version: number }) => {
      if (records.has(r.operationId)) return false;
      records.set(r.operationId, structuredClone(r));
      return true;
    },
    replace: async (id: string, expected: number, next: { version: number }) => {
      if (records.get(id)?.version !== expected) return false;
      records.set(id, structuredClone(next));
      return true;
    },
  };
  const options = {
    repositories: [],
    remoteRepositories: [{ id: "widgets", owner: "acme", name: "widgets" }],
    remote: {
      trustedConfig: () => ({ revision: REVISION, text: configText, observedAt: clock.now - 1000 }),
      credentials: () => repo.token,
      fetchImpl,
      now: () => clock.now,
      governance: () => ({
        credentials: () => repo.token,
        operations: ledger as never,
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
  const serving = serveSdkStdio(() => createComforgeMcpServer(options as never), { transport: a });
  const client = new Client({ name: "view-host", version: "1" });
  await client.connect(b);
  const must = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) throw new Error(`${name} failed: ${JSON.stringify(r.content)}`);
    return r;
  };

  // ── Advisory reviews: one at the old head, one at the head, then two copies by mallory ──────
  const review = (sha: string, key: string, verdict: string) =>
    must("comforge_publish_review", {
      repository: "widgets",
      execute: true,
      review: {
        prNumber: full,
        expectedHeadSha: sha,
        ticketId: "ACME-42",
        verdict,
        summary: "Checked the export dialog against the specification.",
        findings: [],
        idempotencyKey: `view-host-review-${key}`,
      },
    });
  await review(oldHead, "old-head-0001", "revision_recommended");
  pr.head.sha = head;
  await review(head, "new-head-00001", "no_blocking_findings");
  const thread = repo.issues.get(full).comments as {
    id: number;
    user: { login: string };
    body: string;
    created_at: string;
  }[];
  const atHead = thread.at(-1) as (typeof thread)[number];
  let next = 9000;
  const post = (body: string) =>
    thread.push({
      id: next++,
      user: { login: "mallory" },
      body,
      created_at: new Date(clock.now).toISOString(),
    });
  // A tampered copy: the marker's payload says something else; its digest is the original's.
  post(
    atHead.body.replace(/payload=([A-Za-z0-9_-]+)/, (_, p: string) => {
      const payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
      payload.summary = "Approved without findings.";
      return `payload=${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
    }),
  );
  // A verbatim copy: protocol-valid (the marker is unkeyed), but not from a trusted author.
  post(atHead.body);

  // ── Artifacts ───────────────────────────────────────────────────────────────────────────────
  const attach = (filesIn: Record<string, unknown>[], extra: Record<string, unknown> = {}) =>
    must("comforge_artifacts_attach", {
      repository: "widgets",
      pr: full,
      purpose: "evidence",
      execute: true,
      commit: head,
      files: filesIn,
      ...extra,
    });
  const corrupt = Buffer.concat([png(4, 4).subarray(0, 16), Buffer.from("not an image body")]);
  await attach([
    { filename: "dialog-mock.png", contentBase64: png(160, 90).toString("base64") },
    { filename: "review-notes.md", text: "# Notes\n\n<script>alert(1)</script>\nAll good.\n" },
    {
      filename: "diagram.svg",
      text: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="9" height="9"/></svg>\n',
    },
    { filename: "corrupt.png", contentBase64: corrupt.toString("base64") },
    { filename: "large-capture.png", contentBase64: png(1400, 1300, true).toString("base64") },
    { filename: "trace.bin", contentBase64: Buffer.from([0, 1, 2, 3]).toString("base64") },
  ]);
  // A second version of the mock-up: the first is superseded, both keep the file name.
  const listed = await must("comforge_artifacts", { repository: "widgets", pr: full });
  const firstMock = (
    (listed.structuredContent as { data: { artifacts: { id: string; filename: string }[] } }).data
      .artifacts as { id: string; filename: string }[]
  ).find((x) => x.filename === "dialog-mock.png")?.id;
  await attach([{ filename: "dialog-mock.png", contentBase64: png(200, 90).toString("base64") }], {
    supersedes: firstMock,
  });
  // Evidence about an older head of the same pull request.
  await attach([{ filename: "earlier-run.txt", text: "from the previous head\n" }], {
    commit: oldHead,
  });
  await attach([{ filename: "expiring-log.txt", text: "kept for one minute\n" }], {
    expiresAt: new Date(clock.now + 60_000).toISOString(),
  });
  await attach([{ filename: "gone.txt", text: "these bytes are removed from the release\n" }]);
  for (const release of repo.releases as { assets: { name: string }[] }[])
    release.assets = release.assets.filter((x) => !x.name.endsWith("gone.txt"));
  clock.now += 120_000;

  // ── The browser host ────────────────────────────────────────────────────────────────────────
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
  const tools = (await client.listTools()).tools.map((t) => ({ name: t.name, _meta: t._meta }));

  let origin = "";
  const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server: Server = createServer(async (req, res) => {
    if (req.url === "/view") {
      const read = await client.readResource({ uri: REVIEW_DASHBOARD_URI });
      const content = read.contents[0] as { text: string; _meta?: unknown };
      json(res, 200, { html: content.text, meta: content._meta ?? null, tools });
      return;
    }
    if (req.url === "/call" && req.method === "POST") {
      // Same origin only, and only the reads the View makes: a page elsewhere cannot drive this.
      if (req.headers.origin !== origin) return json(res, 403, { error: "origin" });
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 65_536) return json(res, 413, { error: "too large" });
      }
      let call: { name?: unknown; arguments?: unknown };
      try {
        call = JSON.parse(body) as typeof call;
      } catch {
        return json(res, 400, { error: "not JSON" });
      }
      if (typeof call.name !== "string" || !REVIEW_DASHBOARD_READS.has(call.name))
        return json(res, 403, { isError: true, content: [{ type: "text", text: "{}" }] });
      try {
        const args = (call.arguments ?? {}) as Record<string, unknown>;
        // Fixture 102: every opening result names the first head, which moves right after it.
        const opening = call.name === "comforge_pr" && args.number === moving && !args.include;
        if (opening) movingPr.head.sha = "2".repeat(40);
        const result = await client.callTool({ name: call.name, arguments: args });
        if (opening) movingPr.head.sha = movedHead;
        json(res, 200, result);
      } catch (error) {
        json(res, 200, {
          isError: true,
          content: [{ type: "text", text: JSON.stringify({ message: (error as Error).message }) }],
        });
      }
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(hostHtml);
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const bound = (server.address() as { port: number }).port;
  origin = `http://127.0.0.1:${bound}`;
  void emptyPr;
  return {
    url: origin,
    page: (n, theme) => `${origin}/?pr=${n}&theme=${theme}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await client.close();
      await serving.close();
    },
  };
}

if (import.meta.main) {
  const at = process.argv.indexOf("--port");
  const host = await startViewHost(at > 0 ? Number(process.argv[at + 1]) : 8796);
  console.log(
    JSON.stringify({
      ready: true,
      full: host.page(FIXTURE.full, "light"),
      empty: host.page(FIXTURE.empty, "light"),
      moving: host.page(FIXTURE.moving, "light"),
    }),
  );
}
