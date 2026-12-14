import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { packCandidates } from "../../tooling/release/candidates";
import { packDistribution } from "../../tooling/release/pack";

// @comforge/mcp as a consumer installs it. Its distribution tarball goes
// into a copy of the independent example; every dependency (the published @comforge
// packages, the MCP SDK and theirs) resolves from the npm registry at the exact versions the
// manifest names, as it would for any consumer (`--prefer-offline` reuses npm's cache). The
// example then runs as its own process under each runtime in COMFORGE_TEST_RUNTIMES (default
// node,bun). No GitHub, no credential.

const REPO = path.resolve(import.meta.dir, "../..");
const RUNTIMES = (process.env.COMFORGE_TEST_RUNTIMES ?? "node,bun").split(",").filter(Boolean);
let work: string;
let consumer: string;
let packed: { tarball: string; files: string[] };

beforeAll(() => {
  work = mkdtempSync(path.join(tmpdir(), "comforge-mcp-consumer-"));
  packed = packDistribution(path.join(work, "pack"), path.join(REPO, "packages", "mcp"));
  consumer = path.join(work, "consumer");
  cpSync(path.join(REPO, "examples", "mcp-consumer"), consumer, { recursive: true });
  const manifest = JSON.parse(readFileSync(path.join(consumer, "package.json"), "utf8"));
  // The unreleased core, github and cli candidates it pins come from this repository's
  // candidate wiring (and override every exact pin on them); the rest from the registry.
  const candidates = packCandidates("@comforge/mcp", path.join(work, "pack"));
  // Every other sibling is installed from its built distribution (what a release ships), never
  // from the workspace link (TypeScript source) and never through npm's cache.
  const declared = JSON.parse(readFileSync(path.join(REPO, "packages", "mcp", "package.json"), "utf8")).dependencies as Record<string, string>;
  const released: Record<string, string> = {};
  for (const dep of Object.keys(declared).filter((d) => d.startsWith("@comforge/") && !(d in candidates)))
    released[dep] = `file:${packDistribution(path.join(work, "pack"), path.join(REPO, "packages", dep.slice("@comforge/".length))).tarball}`;
  manifest.dependencies = { ...manifest.dependencies, ...candidates, ...released, "@comforge/mcp": `file:${packed.tarball}` };
  manifest.overrides = { ...candidates, ...released };
  writeFileSync(path.join(consumer, "package.json"), JSON.stringify(manifest));
  const install = spawnSync("npm", ["install", "--prefer-offline", "--no-audit", "--no-fund", "--ignore-scripts"], { cwd: consumer, encoding: "utf8" });
  if (install.status !== 0) throw new Error(install.stderr);
}, 600_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("@comforge/mcp installed from its distribution tarball", () => {
  test("the tarball ships the manifest, compiled dist with declarations, README and llms.txt only", () => {
    const files = packed.files.map((f) => f.replace(/^package\//, ""));
    expect(files.filter((f) => !f.startsWith("dist/")).sort()).toEqual(["README.md", "llms.txt", "package.json"]);
    for (const m of ["bin", "index", "server", "http", "stdio", "tools", "contracts"])
      for (const ext of [".js", ".d.ts"]) expect(files).toContain(`dist/${m}${ext}`);
    expect(files.some((f) => f.startsWith("src/") || f.startsWith("test/"))).toBe(false);
  });

  test("manifest: an executable, typed exports and exact published dependencies", () => {
    const manifest = JSON.parse(readFileSync(path.join(consumer, "node_modules", "@comforge", "mcp", "package.json"), "utf8"));
    expect(manifest.bin).toEqual({ "comforge-mcp": "./dist/bin.js" });
    expect(manifest.exports["."]).toEqual({ types: "./dist/index.d.ts", default: "./dist/index.js" });
    // Exactly the source manifest's dependencies; every Comforge sibling is an exact version.
    const source = JSON.parse(readFileSync(path.join(REPO, "packages", "mcp", "package.json"), "utf8"));
    expect(manifest.dependencies).toEqual(source.dependencies);
    for (const [name, version] of Object.entries(manifest.dependencies as Record<string, string>))
      if (name.startsWith("@comforge/")) expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.dependencies["@modelcontextprotocol/server"]).toBe("2.5.0");
    expect(manifest.dependencies["@modelcontextprotocol/sdk"]).toBeUndefined();
    const bin = path.join(consumer, "node_modules", ".bin", "comforge-mcp");
    expect(lstatSync(bin).isSymbolicLink()).toBe(true);
    expect(readFileSync(bin, "utf8").startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect(statSync(bin).mode & 0o111).not.toBe(0);
  });

  test("nothing private ships: no portfolio identifiers, application imports, paths or credentials", () => {
    const root = path.join(consumer, "node_modules", "@comforge", "mcp");
    const text = packed.files.map((f) => readFileSync(path.join(root, f.replace(/^package\//, "")), "utf8")).join("\n");
    for (const pattern of [
      /vikramrao1994\/portfolio/,
      /@\/lib\//,
      /engineering-gateway/,
      /\/Users\//,
      /gh[pousr]_[A-Za-z0-9]{30,}/,
      /portfolio-lifecycle|portfolio-mcp/,
      /COMFORGE-[A-Z]+-\d{3}/,
    ])
      expect(pattern.test(text)).toBe(false);
  });

  test.each(RUNTIMES)("the example (a Makefile and a TypeScript repository, stdio and HTTP) passes under %s", (runtime) => {
    const r = spawnSync(runtime, ["demo.mjs"], {
      cwd: consumer,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" } as unknown as NodeJS.ProcessEnv,
    });
    const out = JSON.parse(r.stdout) as { runtime: string; checks: unknown[]; failed: string[] };
    expect(out.failed).toEqual([]);
    expect(out.checks).toHaveLength(13);
    expect(r.status).toBe(0);
  }, 120_000);

  test.each(RUNTIMES)("without the optional knowledge package there is no knowledge host, and nothing else changes (%s)", (runtime) => {
    // The consumer never asked for @comforge/knowledge: it is not installed, the server starts
    // (the demo above), and the host helper reports that no knowledge can be served.
    expect(existsSync(path.join(consumer, "node_modules", "@comforge", "knowledge"))).toBe(false);
    const script =
      'import { createCheckoutKnowledge, KNOWLEDGE_TOOLS } from "@comforge/mcp";' +
      "const host = await createCheckoutKnowledge({ repositories: [], runtime() { throw new Error('unused'); } });" +
      "console.log(JSON.stringify({ host: host === null ? null : 'present', tools: KNOWLEDGE_TOOLS.length }));";
    const r = spawnSync(runtime, ["--input-type=module", "-e", script], { cwd: consumer, encoding: "utf8" });
    expect(r.stderr.split("\n").filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l))).toEqual([]);
    expect(JSON.parse(r.stdout)).toEqual({ host: null, tools: 3 });
  });

  test.each(RUNTIMES)("0.17.0 under %s: both Views load through their public entry points; a foreign request is served", (runtime) => {
    const script = [
      'import { appsExtension, createPrincipalServing, KNOWLEDGE_EXPLORER_URI, REVIEW_DASHBOARD_URI } from "@comforge/mcp";',
      'import { KNOWLEDGE_EXPLORER_HTML } from "@comforge/mcp/views/knowledge-explorer";',
      'import { McpServer } from "@modelcontextprotocol/server";',
      "const reads = {};",
      "appsExtension({ reviewDashboard: true, knowledgeExplorer: true }).setup({ capability() {}, mcp: { registerResource(_n, uri, _m, read) { reads[uri] = read; } } });",
      "const html = {};",
      "for (const uri of [REVIEW_DASHBOARD_URI, KNOWLEDGE_EXPLORER_URI]) html[uri] = (await reads[uri](new URL(uri))).contents[0].text.slice(0, 15);",
      "const serving = createPrincipalServing({ build: () => new McpServer({ name: 'e', version: '1' }) });",
      "const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });",
      "const bytes = new TextEncoder().encode(body); let done = false;",
      "const foreign = { url: 'https://h.test/mcp', method: 'POST', bodyUsed: false,",
      "  headers: { forEach(f) { f('application/json', 'content-type'); f('application/json, text/event-stream', 'accept'); } },",
      "  body: { locked: false, getReader: () => ({ read: async () => done ? { done: true } : (done = true, { done: false, value: bytes }), releaseLock() {} }) },",
      "  signal: { aborted: false, addEventListener() {}, removeEventListener() {} } };",
      "const r = await serving.serve(foreign, { id: 'a', profiles: ['read-only'], repositories: '*' });",
      "console.log(JSON.stringify({ html, explorer: KNOWLEDGE_EXPLORER_HTML.length > 100_000, status: r.status }));",
    ].join("\n");
    const r = spawnSync(runtime, runtime === "node" ? ["--input-type=module", "-e", script] : ["-e", script], { cwd: consumer, encoding: "utf8" });
    expect(r.stderr.split("\n").filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l))).toEqual([]);
    expect(JSON.parse(r.stdout)).toEqual({
      html: { "ui://comforge/review-dashboard": "<!doctype html>", "ui://comforge/knowledge-explorer": "<!doctype html>" },
      explorer: true,
      status: 200,
    });
  });

  test("a one-file bundle leaves the Views out by their public entry points (the bundling contract)", async () => {
    const { build } = await import("esbuild");
    const entry = path.join(consumer, "bundle-entry.mjs");
    writeFileSync(entry, 'export { createComforgeMcpServer, createPrincipalServing } from "@comforge/mcp";\n');
    const bundle = async (exclude: boolean) => {
      let met = 0;
      const r = await build({
        entryPoints: [entry],
        bundle: true,
        write: false,
        format: "esm",
        platform: "neutral",
        mainFields: ["module", "main"],
        conditions: ["workerd", "worker", "import"],
        external: ["node:*", "@comforge/knowledge", "@comforge/artifacts", "@comforge/ledger/sqlite", "bun:sqlite"],
        absWorkingDir: consumer,
        logLevel: "silent",
        plugins: exclude
          ? [
              {
                name: "views-off",
                setup(b) {
                  b.onResolve({ filter: /^@comforge\/mcp\/views\// }, () => {
                    met++;
                    return { path: "views-off", namespace: "views-off" };
                  });
                  b.onLoad({ filter: /.*/, namespace: "views-off" }, () => ({ contents: 'throw new Error("Apps are off");', loader: "js" }));
                },
              },
            ]
          : [],
      });
      const text = r.outputFiles[0]?.text ?? "";
      return { bytes: Buffer.byteLength(text), views: (text.match(/<!doctype html>/g) ?? []).length, met };
    };
    const withViews = await bundle(false);
    const without = await bundle(true);
    expect(withViews.views).toBe(2);
    expect(without.views).toBe(0);
    expect(without.met).toBe(2);
    // Each View is about 430 KB; leaving both out saves at least 800 KB of the bundle.
    expect(withViews.bytes - without.bytes).toBeGreaterThan(800_000);
    console.log(JSON.stringify({ bundleBytes: { withViews: withViews.bytes, withoutViews: without.bytes } }));
  }, 120_000);
});
