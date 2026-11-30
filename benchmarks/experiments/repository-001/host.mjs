#!/usr/bin/env node
/**
 * Cost: none with --knowledge off|lexical or a synthetic embedder; with a provider embedder,
 * one embedding call per indexed batch and one per hybrid query, each logged.
 *
 * The MCP server the repository-001 arms C and D run: the published `@comforge/mcp` stdio server
 * (exact pin in this directory's lockfile) over one prepared repository, read-only profile, the
 * `investigation` tool set, compact discovery. The only thing that differs between C and D is
 * `--knowledge`:
 *
 *   lexical  @comforge/knowledge with no embedder
 *   hybrid   the same service with an embedder over a frozen vector snapshot (`--vectors FILE`,
 *            copied into the run); only sections missing from it, and each query, are embedded
 *
 *   node host.mjs --repository DIR --knowledge lexical|hybrid [--vectors FILE] --usage-log FILE
 *
 * Embedder (hybrid only), from the environment the harness sets:
 *   BENCH_EMBED_SYNTHETIC=1                    deterministic hash vectors (dry run; meaningless ranking)
 *   BENCH_EMBED_URL, BENCH_EMBED_MODEL,
 *   BENCH_EMBED_DIMENSIONS, BENCH_EMBED_KEY    an OpenAI-compatible /embeddings endpoint
 * The credential is read here and never logged or returned.
 */
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { defaultRuntime, parseConfig } from "@comforge/cli";
import { spawnSync } from "node:child_process";
import { createKnowledgeService, DEFAULT_POLICY, parsePolicy, serviceSource } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import { EMBEDDING_MODEL, STORED_DIMENSIONS } from "@comforge/knowledge/semantic";
import { serveStdio } from "@comforge/mcp";

const argv = process.argv.slice(2);
const values = (flag) => argv.flatMap((a, i) => (a === flag && argv[i + 1] ? [argv[i + 1]] : []));
const fail = (message) => {
  process.stderr.write(`bench-host: ${message}\n`);
  process.exit(2);
};
const mode = values("--knowledge")[0] ?? "lexical";
if (!["lexical", "hybrid"].includes(mode)) fail(`unknown knowledge mode ${mode}`);
const repository = path.resolve(values("--repository")[0] ?? process.cwd());
const vectorFile = values("--vectors")[0] ?? null;
const usageLog = values("--usage-log")[0] ?? null;
const log = (record) => {
  if (usageLog) appendFileSync(usageLog, `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
};


/** The repository's committed corpus policy (comforge.knowledge.json at the base ref), as the
 * published checkout knowledge reads it; the package default when the file is absent. */
function repositoryPolicy(root) {
  const r = spawnSync("git", ["show", "refs/remotes/origin/main:comforge.knowledge.json"], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) return DEFAULT_POLICY;
  const record = JSON.parse(r.stdout);
  return record.policy === undefined ? DEFAULT_POLICY : parsePolicy(record.policy);
}

const base = defaultRuntime();
const git = (cwd, ...a) => {
  const r = base.run("git", a, { cwd });
  if (r.status !== 0) fail(`${cwd} is not a Git repository`);
  return r.stdout.trim();
};
const root = git(repository, "rev-parse", "--show-toplevel");
const commonDir = path.resolve(root, git(root, "rev-parse", "--git-common-dir"));
// A revision that predates the repository's comforge.config.json is still served: knowledge
// needs only an id, and every lifecycle read then refuses as it would on that revision.
const shown = base.run("git", ["show", "refs/remotes/origin/main:comforge.config.json"], { cwd: root });
const config = shown.status === 0 ? parseConfig(shown.stdout, "comforge.config.json") : null;
const fallbackId = values("--repository-id")[0] ?? null;
if (!config && !fallbackId) fail(`${root} has no comforge.config.json on origin/main and no --repository-id`);
const id = config ? config.repository.name.toLowerCase().replace(/[^a-z0-9._-]/g, "-").slice(0, 64) : fallbackId;
const binding = {
  id,
  root,
  commonDir,
  owner: config?.repository.owner ?? "local",
  name: config?.repository.name ?? id,
};

/** Word-hash vectors in the store's own format; exercises the plumbing, ranks nothing meaningfully. */
function syntheticEmbedder(dimensions = STORED_DIMENSIONS) {
  return {
    model: EMBEDDING_MODEL,
    dimensions,
    async embed(inputs) {
      return inputs.map((text) => {
        const v = new Float32Array(dimensions);
        for (const word of text.toLowerCase().split(/\W+/).filter(Boolean)) {
          const h = createHash("sha256").update(word).digest();
          v[h[0] % dimensions] += 1;
        }
        return v;
      });
    },
  };
}

function providerEmbedder() {
  const url = process.env.BENCH_EMBED_URL;
  const model = process.env.BENCH_EMBED_MODEL;
  const dimensions = Number(process.env.BENCH_EMBED_DIMENSIONS);
  if (model !== EMBEDDING_MODEL || dimensions !== STORED_DIMENSIONS)
    fail(`the knowledge store holds ${EMBEDDING_MODEL}/${STORED_DIMENSIONS} vectors; got ${model}/${dimensions}`);
  const key = process.env.BENCH_EMBED_KEY;
  if (!url || !model || !dimensions || !key) fail("hybrid mode needs BENCH_EMBED_URL, _MODEL, _DIMENSIONS and _KEY");
  // Hard cap for this run (the campaign's remaining authorization, passed by the runner). It is
  // checked before every call with a conservative estimate (one token per 3 characters), so the
  // authorized maximum is never exceeded; past it, the call is refused and the package falls
  // back to its lexical ranking, which the log records.
  const maxCalls = Number(process.env.BENCH_EMBED_MAX_CALLS);
  const maxTokens = Number(process.env.BENCH_EMBED_MAX_TOKENS);
  if (!Number.isInteger(maxCalls) || !Number.isInteger(maxTokens) || maxCalls < 0 || maxTokens < 0)
    fail("hybrid mode needs BENCH_EMBED_MAX_CALLS and BENCH_EMBED_MAX_TOKENS");
  let calls = 0;
  let tokens = 0;
  return {
    model,
    dimensions,
    async embed(inputs, options = {}) {
      const estimate = Math.ceil(inputs.reduce((n, s) => n + s.length, 0) / 3);
      if (calls + 1 > maxCalls || tokens + estimate > maxTokens) {
        log({ kind: "embedding-refused", reason: "cap", inputs: inputs.length, estimate, calls, tokens });
        throw new Error("embedding cap reached");
      }
      calls++;
      tokens += estimate;
      const started = Date.now();
      const res = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ model, input: inputs, dimensions }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      });
      const body = res.ok ? await res.json() : null;
      log({
        kind: "embedding",
        inputs: inputs.length,
        chars: inputs.reduce((n, s) => n + s.length, 0),
        tokens: body?.usage?.prompt_tokens ?? null,
        status: res.status,
        ms: Date.now() - started,
      });
      if (!res.ok || !Array.isArray(body?.data)) throw new Error(`embedding provider http ${res.status}`);
      return body.data.map((d) => Float32Array.from(d.embedding));
    },
  };
}

let knowledge;
{
  const embedder =
    mode === "hybrid" ? (process.env.BENCH_EMBED_SYNTHETIC === "1" ? syntheticEmbedder() : providerEmbedder()) : null;
  const service = createKnowledgeService({
    startDir: root,
    sqlite: await runtimeSqlite(),
    policy: repositoryPolicy(root),
    embedder,
    ...(vectorFile ? { vectorFile: path.resolve(vectorFile) } : {}),
  });
  if (embedder) {
    const started = Date.now();
    try {
      const indexed = await service.embed();
      log({ kind: "index", synthetic: process.env.BENCH_EMBED_SYNTHETIC === "1", model: embedder.model, ms: Date.now() - started, result: indexed });
    } catch (e) {
      // Without section vectors every search is the lexical ranking (the package's fallback).
      log({ kind: "index-failed", fallback: "lexical", reason: String(e?.message ?? e), ms: Date.now() - started });
    }
  }

  const source = serviceSource(service, { hybrid: mode === "hybrid" });
  knowledge = { source: (r) => (r.id === binding.id ? source : undefined) };
}
log({ kind: "start", knowledge: mode, toolset: "investigation" });

const runtime = () => ({ ...base, cwd: binding.root });
await serveStdio({
  repositories: [binding],
  ...(knowledge ? { knowledge } : {}),
  principal: { id: "local", profiles: ["read-only"], repositories: "*" },
  host: { runtime },
  compactDiscovery: true,
  toolset: "investigation",
  // The sandbox gives the server no GitHub egress or credential, so every GitHub read could only
  // fail: they are left out of discovery, as the package's own --offline launch does.
  trackerReads: { available: false, reason: "offline benchmark: no GitHub egress or credential" },
});
