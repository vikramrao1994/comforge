/**
 * `bun evaluation/run.ts [--out evaluation/results]` — Phase 6 measurements, written as raw JSON.
 *
 * Paths compared at one exact source SHA and corpus policy (evaluation/queries.json, frozen
 * before any output was observed):
 *   local  — the published SDK path: `openKnowledgeBundle` over the runtime's native SQLite
 *            (bun:sqlite), on the bundle the published builder wrote, through `bundleSource`;
 *   worker — the published MCP tools over Streamable HTTP, with a real OAuth token, served by the
 *            Worker in workerd (`wrangler dev`). This is the Worker runtime on this machine, not
 *            the Cloudflare network: no live deployment exists, and none is claimed.
 * Both paths ask the same GitHub reference reader for freshness.
 *
 * Transport comparison removes only `freshness.checkedAt` and the three envelope fields the
 * published MCP wrapper adds (`repository`, `untrusted`, and `digest` on get). Latency is
 * end-to-end wall time from this client; server CPU is not observable locally and is not
 * reported.
 */
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { bundleSource, parsePolicy } from "@comforge/knowledge";
import { openKnowledgeBundle } from "@comforge/knowledge/bundle";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import { buildSnapshot } from "../scripts/snapshot.ts";
import { referenceReader } from "../src/freshness.ts";
import { authorize, callTool, initialize, startWorker } from "../test/support/client.ts";
import { CORPUS_PATHS, inputDigests, OUTPUT_PATHS } from "./inputs.ts";

const APP = path.join(import.meta.dirname, "..");
const REPO = path.join(APP, "..", "..");
const out = path.resolve(
  process.argv[process.argv.indexOf("--out") + 1] ?? path.join(APP, "evaluation", "results"),
);
const { spawnSync } = await import("node:child_process");
const run = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, {
    cwd: APP,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};

type Case = {
  id: string;
  kind: "search" | "get";
  input: Record<string, unknown>;
  expect: {
    rank?: number;
    topK?: number;
    path?: string;
    minResults?: number;
    maxResults?: number;
    status?: string;
  };
};
const frozen = JSON.parse(readFileSync(path.join(APP, "evaluation", "queries.json"), "utf8")) as {
  cases: Case[];
};
const TOOL = { search: "comforge_knowledge_search", get: "comforge_knowledge_get" } as const;

const strip = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v, (k, x) => (k === "checkedAt" ? undefined : x)));
const unwrapWorker = (data: Record<string, unknown> | undefined) => {
  if (!data) return data;
  const { repository: _r, untrusted: _u, digest: _d, ...rest } = data;
  return rest;
};
const ranked = (o: unknown) => {
  const results = (
    o as {
      results?: {
        rank: number;
        score: number;
        document: { path: string };
        sections: { sectionId?: string }[];
      }[];
    }
  )?.results;
  return Array.isArray(results)
    ? results.map((r) => ({
        rank: r.rank,
        path: r.document.path,
        score: r.score,
        sections: r.sections.map((x) => x.sectionId ?? null),
      }))
    : null;
};
function content(c: Case, o: unknown): { pass: boolean; observed: string } {
  const list = ranked(o);
  if (c.kind === "get") {
    const status = (o as { status?: string })?.status;
    return { pass: status === c.expect.status, observed: `status ${status}` };
  }
  const paths = (list ?? []).map((r) => r.path);
  if (c.expect.rank)
    return { pass: paths[0] === c.expect.path, observed: `rank1 ${paths[0] ?? "-"}` };
  if (c.expect.topK)
    return {
      pass: paths.slice(0, c.expect.topK).includes(c.expect.path ?? ""),
      observed: `rank ${paths.indexOf(c.expect.path ?? "") + 1 || "absent"}`,
    };
  if (c.expect.minResults !== undefined)
    return { pass: paths.length >= c.expect.minResults, observed: `${paths.length} results` };
  if (c.expect.maxResults !== undefined)
    return { pass: paths.length <= c.expect.maxResults, observed: `${paths.length} results` };
  return { pass: false, observed: "no expectation" };
}
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round((s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0) * 10) / 10;
};
const summary = (xs: number[]) => ({
  n: xs.length,
  p50: pct(xs, 50),
  p95: pct(xs, 95),
  p99: pct(xs, 99),
  max: Math.round(Math.max(...xs) * 10) / 10,
});

// --- build at one SHA -------------------------------------------------------------------------
const revision = run("git", ["-C", REPO, "rev-parse", "HEAD"]).trim();
// The measured inputs must be exactly the committed ones (evaluation/inputs.ts): refuse a tree
// with uncommitted changes to the host or the corpus.
const dirty = run("git", [
  "-C",
  REPO,
  "status",
  "--porcelain",
  "--",
  "apps/knowledge-mcp",
  ...CORPUS_PATHS,
])
  .split("\n")
  .filter(Boolean)
  .filter((line) => !OUTPUT_PATHS.some((p) => line.slice(3).startsWith(p)));
if (dirty.length && !process.argv.includes("--allow-dirty"))
  throw new Error(`commit first; the evaluation measures committed inputs:\n${dirty.join("\n")}`);
const inputs = inputDigests(REPO, revision);
const packageVersion = (name: string) =>
  (
    JSON.parse(readFileSync(path.join(APP, "node_modules", name, "package.json"), "utf8")) as {
      version: string;
    }
  ).version;
const packages = Object.fromEntries(
  [
    "@comforge/knowledge",
    "@comforge/mcp",
    "@comforge/cli",
    "@modelcontextprotocol/server",
    "@cloudflare/workers-oauth-provider",
    "wrangler",
  ].map((n) => [n, packageVersion(n)]),
);
const work = mkdtempSync(path.join(tmpdir(), "knowledge-eval-"));
const t0 = performance.now();
const built = await buildSnapshot({ repo: REPO, revision, workDir: work });
const buildMs = performance.now() - t0;
mkdirSync(path.join(APP, ".snapshot"), { recursive: true });
writeFileSync(path.join(APP, ".snapshot", "snapshot.json"), built.snapshotText);
writeFileSync(path.join(APP, ".snapshot", "manifest.json"), built.manifestText);
run("bun", ["build.ts", "--outfile", "dist/worker.js"]);
run("bun", [
  "build.ts",
  "--entry",
  "test/support/testWorker.ts",
  "--outfile",
  "dist-test/worker.js",
]);
const workerBytes = statSync(path.join(APP, "dist", "worker.js")).size;
const workerGzip = gzipSync(readFileSync(path.join(APP, "dist", "worker.js"))).byteLength;

// --- local path -------------------------------------------------------------------------------
const policy = parsePolicy(JSON.parse(JSON.parse(built.snapshotText).policyText).policy);
const reference = referenceReader({}, built.manifest.repository);
const local = bundleSource(
  openKnowledgeBundle({
    file: path.join(work, "bundle.sqlite"),
    sqlite: await runtimeSqlite(),
    policy,
    expect: {
      repository: built.manifest.repository,
      revision,
      sha256: built.manifest.bundle.sha256,
    },
  }),
  { reference: () => reference.read() },
);
const localOut: Record<string, unknown> = {};
const localFirstMs: number[] = [];
const localMs: number[] = [];
for (const c of frozen.cases) {
  const s = performance.now();
  try {
    localOut[c.id] = strip(
      c.kind === "search" ? await local.search(c.input) : await local.get(c.input),
    );
  } catch (e) {
    localOut[c.id] = { error: (e as Error).name };
  }
  localFirstMs.push(performance.now() - s);
}
for (let i = 0; i < 10; i += 1)
  for (const c of frozen.cases) {
    const s = performance.now();
    await (c.kind === "search" ? local.search(c.input) : local.get(c.input));
    localMs.push(performance.now() - s);
  }

// --- worker path ------------------------------------------------------------------------------
const persist = path.join(work, "state");
const users = [1001, 1002, 1003, 1004, 1005];
const configDir = path.join(APP, ".wrangler", "configs");
mkdirSync(configDir, { recursive: true });
const cfg = JSON.parse(
  readFileSync(path.join(APP, "wrangler.test.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""),
);
cfg.main = path.relative(configDir, path.join(APP, "dist-test", "worker.js"));
cfg.vars.ALLOWED_GITHUB_USER_IDS = users.join(",");
const config = path.join(configDir, "eval.json");
writeFileSync(config, JSON.stringify(cfg));
writeFileSync(
  path.join(work, "control.json"),
  readFileSync(path.join(APP, "evaluation", "control.dev.json")),
);
run(path.join(APP, "node_modules", ".bin", "wrangler"), [
  "kv",
  "key",
  "put",
  "control/v1",
  "--path",
  path.join(work, "control.json"),
  "--binding",
  "KNOWLEDGE_CONTROL",
  "-c",
  config,
  "--local",
  "--persist-to",
  persist,
]);

const startMs = performance.now();
let worker = await startWorker({ config, port: 8795, persist });
const startupMs = performance.now() - startMs;
const tokens: string[] = [];
for (const u of users) tokens.push((await authorize(worker.base, u)).tokens?.access_token ?? "");
const [t1] = tokens as [string];
await initialize(worker.base, t1);

// Cold: the first knowledge read imports the snapshot into a new Durable Object and verifies it.
let s = performance.now();
await callTool(worker.base, t1, "comforge_knowledge_status", { repository: "comforge" });
const coldImportMs = performance.now() - s;

const workerOut: Record<string, unknown> = {};
const failures: string[] = [];
for (const c of frozen.cases) {
  const r = await callTool(worker.base, t1, TOOL[c.kind], { repository: "comforge", ...c.input });
  if (r.result?.isError || !r.result?.structuredContent) {
    failures.push(`${c.id}: ${r.text.slice(0, 200)}`);
    workerOut[c.id] = { error: "tool-error" };
  } else
    workerOut[c.id] = strip(
      unwrapWorker((r.result.structuredContent as { data: Record<string, unknown> }).data),
    );
}

// Warm: the search cases, round-robin across principals (60 requests a minute each).
const warmMs: number[] = [];
const searches = frozen.cases.filter((c) => c.kind === "search");
for (let i = 0; i < 200; i += 1) {
  const c = searches[i % searches.length] as Case;
  const token = tokens[1 + (i % (tokens.length - 1))] as string;
  s = performance.now();
  const r = await callTool(worker.base, token, TOOL.search, { repository: "comforge", ...c.input });
  warmMs.push(performance.now() - s);
  if (r.status !== 200) failures.push(`warm ${i}: HTTP ${r.status}`);
}
// Concurrency: 4 in flight per principal (the limit), 4 principals at once.
s = performance.now();
const burst = await Promise.all(
  tokens
    .slice(1)
    .flatMap((token) =>
      Array.from({ length: 4 }, () =>
        callTool(worker.base, token, TOOL.search, { repository: "comforge", query: "governance" }),
      ),
    ),
);
const burstMs = performance.now() - s;
const burstStatuses = burst.map((r) => r.status);

// Cold isolate, imported Durable Object: restart the runtime on the same state.
await worker.stop();
worker = await startWorker({ config, port: 8795, persist });
const t = (await authorize(worker.base, users[0] as number)).tokens?.access_token ?? "";
s = performance.now();
await callTool(worker.base, t, "comforge_knowledge_status", { repository: "comforge" });
const coldRestartMs = performance.now() - s;
await worker.stop();

// --- compare ----------------------------------------------------------------------------------
const rows = frozen.cases.map((c) => {
  const l = localOut[c.id];
  const w = workerOut[c.id];
  const transportEqual = JSON.stringify(l) === JSON.stringify(w);
  const cl = content(c, l);
  const cw = content(c, w);
  return {
    id: c.id,
    transportEqual,
    localContent: cl,
    workerContent: cw,
    localRanked: ranked(l),
    workerRanked: ranked(w),
  };
});
const result = {
  schema: "comforge-knowledge-mcp-eval-result/v2",
  measuredAt: new Date().toISOString(),
  environment: {
    workerRuntime: `workerd via wrangler dev ${packages.wrangler} on this machine (not the Cloudflare network)`,
    platform: `${process.platform} ${process.arch}`,
    bun: Bun.version,
    compatibilityDate: "2026-12-01",
  },
  packages,
  inputs,
  source: {
    repository: built.manifest.repository,
    revision,
    policyDigest: built.manifest.corpusPolicy.digest,
    logicalDigest: built.manifest.bundle.logicalDigest,
    snapshotSha256: built.manifest.snapshot.sha256,
  },
  corpus: { documents: built.manifest.bundle.documents, sections: built.manifest.bundle.sections },
  parity: {
    cases: rows.length,
    transportRegressions: rows.filter((r) => !r.transportEqual).map((r) => r.id),
    localContentPasses: rows.filter((r) => r.localContent.pass).length,
    workerContentPasses: rows.filter((r) => r.workerContent.pass).length,
    contentFailures: rows
      .filter((r) => !r.localContent.pass)
      .map((r) => ({ id: r.id, observed: r.localContent.observed })),
    rows,
  },
  sizes: {
    snapshotBytes: built.manifest.snapshot.bytes,
    sqliteBundleBytes: built.manifest.bundle.bytes,
    workerScriptBytes: workerBytes,
    workerScriptGzipBytes: workerGzip,
    snapshotBuildMs: Math.round(buildMs),
  },
  latencyMs: {
    localSdkFirstPass: summary(localFirstMs),
    localSdk: summary(localMs),
    workerColdFirstReadWithImport: Math.round(coldImportMs),
    workerColdIsolateImportedObject: Math.round(coldRestartMs),
    workerWarmSearch: summary(warmMs),
    workerBurst16: { wallMs: Math.round(burstMs), statuses: burstStatuses },
    runtimeStartupMs: Math.round(startupMs),
  },
  notMeasured: [
    "server CPU time and peak memory: not observable from a local client; Workers Logs report CPU time per invocation once deployed",
    "live Cloudflare network latency: no deployment exists",
  ],
  failures,
};
mkdirSync(out, { recursive: true });
const file = path.join(out, `eval-${revision.slice(0, 12)}.json`);
writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      file: path.relative(APP, file),
      parity: { ...result.parity, rows: undefined },
      latencyMs: result.latencyMs,
      sizes: result.sizes,
      failures: failures.slice(0, 5),
    },
    null,
    2,
  ),
);
