import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Client as V1Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as V1StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { build } from "esbuild";

// The candidate @comforge/mcp in workerd, composed as the hosted knowledge Worker
// (the knowledge host app) would compose it after adopting SDK v2 (fixtures/knowledgeWorker.ts):
// bundled with the Worker's esbuild settings, served by `wrangler dev --local` with the
// Worker's compatibility flags, driven over real HTTP by a 2026-07-28 client and two 2025-era
// clients (SDK v2 default and SDK v1). Local only: no Cloudflare account, no deployment.

const REPO = path.resolve(import.meta.dir, "../..");
const PORT = 8795;
const URL_ = new URL(`http://127.0.0.1:${PORT}/mcp`);
let work: string;
let wrangler: ReturnType<typeof Bun.spawn> | undefined;
let bytes = 0;

beforeAll(async () => {
  work = mkdtempSync(path.join(tmpdir(), "comforge-worker-"));
  const site = path.join(work, "site");
  mkdirSync(site);
  const result = await build({
    entryPoints: [path.join(import.meta.dir, "fixtures", "knowledgeWorker.ts")],
    outfile: path.join(site, "worker.js"),
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2024",
    conditions: ["workerd", "worker", "import", "default"],
    mainFields: ["module", "main"],
    external: ["cloudflare:*", "node:*"],
    metafile: true,
    logLevel: "silent",
  });
  bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
  writeFileSync(
    path.join(site, "wrangler.jsonc"),
    JSON.stringify({
      name: "comforge-knowledge-fixture",
      main: "worker.js",
      compatibility_date: "2026-12-01",
      compatibility_flags: ["nodejs_compat"],
      no_bundle: true,
    }),
  );
  // The log lives outside the watched directory: wrangler reloads on every change in it.
  const log = Bun.file(path.join(work, "wrangler.log"));
  wrangler = Bun.spawn(
    [path.join(REPO, "node_modules", ".bin", "wrangler"), "dev", "--config", "wrangler.jsonc", "--port", String(PORT), "--ip", "127.0.0.1", "--local"],
    {
      cwd: site,
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
      stdout: log,
      stderr: log,
    },
  );
  for (let i = 0; i < 240; i++) {
    if ((await log.text().catch(() => "")).includes("Ready on")) return;
    await Bun.sleep(250);
  }
  throw new Error(`wrangler dev did not start:\n${await log.text()}`);
}, 90_000);

afterAll(() => {
  wrangler?.kill();
  rmSync(work, { recursive: true, force: true });
});

const auth = { headers: { authorization: "Bearer reader" } };
type Era = "modern" | "legacy-v2" | "legacy-v1";

async function drive(era: Era) {
  const c =
    era === "legacy-v1"
      ? new V1Client({ name: "w", version: "0" })
      : new Client({ name: "w", version: "0" }, era === "modern" ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {});
  await c.connect(
    era === "legacy-v1" ? new V1StreamableHTTPClientTransport(URL_, { requestInit: auth }) : new StreamableHTTPClientTransport(URL_, { requestInit: auth }),
  );
  const tools = (await c.listTools()).tools.map((t) => t.name).sort();
  const search = await c.callTool({
    name: "comforge_knowledge_search",
    arguments: { repository: "comforge", query: "governance" },
  });
  const other = await c.callTool({
    name: "comforge_knowledge_search",
    arguments: { repository: "elsewhere", query: "x" },
  });
  let write: string;
  try {
    const r = await c.callTool({
      name: "comforge_publish_specification",
      arguments: { repository: "comforge" },
    });
    write = r.isError ? "tool-error" : "executed";
  } catch (error) {
    write = `protocol ${(error as { code?: number }).code}`;
  }
  const era_ = era === "legacy-v1" ? "legacy" : (c as Client).getProtocolEra();
  await c.close();
  return {
    era: era_,
    tools,
    search: (search.structuredContent as { ok?: boolean } | undefined)?.ok,
    other: JSON.parse((other.content as { text: string }[])[0]?.text ?? "{}").code,
    write,
  };
}

describe("@comforge/mcp in workerd, as the hosted knowledge Worker composes it", () => {
  test("the bundle stays within the Worker's budget", () => {
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(10 * 1024 * 1024);
  });

  test("2026-07-28 and 2025-era clients get the same read-only knowledge server", async () => {
    const results = {
      modern: await drive("modern"),
      "legacy-v2": await drive("legacy-v2"),
      "legacy-v1": await drive("legacy-v1"),
    };
    expect(results.modern.era).toBe("modern");
    expect(results["legacy-v2"].era).toBe("legacy");
    for (const r of Object.values(results)) {
      expect(r.tools).toEqual(["comforge_capabilities", "comforge_knowledge_get", "comforge_knowledge_search", "comforge_knowledge_status"]);
      expect(r.search).toBe(true);
      expect(r.other).toBe("repository-not-served");
      // No write tool is listed, and naming one never executes it.
      expect(r.write).toBe("protocol -32602");
    }
  }, 60_000);

  test("unauthenticated requests are refused before the MCP layer", async () => {
    const r = await fetch(URL_, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(r.status).toBe(401);
  });

  test("workerd's memory does not grow with the 2025-era request count", async () => {
    // The Worker API exposes no heap, so this reads workerd's resident memory from outside:
    // the retention it guards against grows by hundreds of MB over this run.
    const descendants = (pid: number): number[] => {
      const r = Bun.spawnSync(["pgrep", "-P", String(pid)]);
      const kids = r.stdout.toString().split("\n").filter(Boolean).map(Number);
      return kids.flatMap((k) => [k, ...descendants(k)]);
    };
    const rssKb = () =>
      descendants(wrangler?.pid as number)
        .map((pid) => Bun.spawnSync(["ps", "-o", "rss=,comm=", "-p", String(pid)]).stdout.toString())
        .filter((line) => line.includes("workerd"))
        .reduce((sum, line) => sum + Number.parseInt(line.trim(), 10), 0);
    const call = (id: number) =>
      fetch(URL_, {
        method: "POST",
        headers: {
          authorization: "Bearer reader",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-06-18",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list" }),
      }).then((r) => r.arrayBuffer());
    // workerd's resident memory swings by about 100 MB either way between collections (measured
    // after warm-up: -95 MB to +134 MB over these 3,000 requests, either era), so this cannot
    // resolve small costs. It does catch retained instances: about 240 KB a request, about 700 MB.
    for (let i = 0; i < 1500; i++) await call(i);
    const before = rssKb();
    expect(before).toBeGreaterThan(0);
    for (let i = 0; i < 3000; i++) await call(i);
    const grownMb = (rssKb() - before) / 1024;
    console.log(`workerd RSS growth over 3000 2025-era requests after warm-up: ${grownMb.toFixed(1)} MB`);
    expect(grownMb).toBeLessThan(350);
  }, 300_000);
});
