#!/usr/bin/env node
/**
 * Cost: none for --lexical; with --vectors, one embedding call per batch of sections missing
 * from the seed snapshot, under the caps in the environment (BENCH_EMBED_*), each logged.
 *
 * Builds the knowledge index of a prepared repository before its session starts, so every
 * MCP arm meets a ready index, and (for the hybrid arm) the frozen vector snapshot.
 *
 *   node index.mjs --repository DIR [--vectors OUT --seed FILE] --usage-log FILE
 *
 * Vectors are keyed by section content, so a seed snapshot from the same corpus supplies
 * every unchanged section; only the rest is embedded. Orphans are removed: the snapshot holds
 * exactly this tree's sections.
 */
import { appendFileSync, copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createKnowledgeService, DEFAULT_POLICY, parsePolicy } from "@comforge/knowledge";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import { EMBEDDING_MODEL, STORED_DIMENSIONS } from "@comforge/knowledge/semantic";

const argv = process.argv.slice(2);
const value = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
};
const fail = (m) => {
  process.stderr.write(`bench-index: ${m}\n`);
  process.exit(2);
};
const repository = path.resolve(value("--repository") ?? fail("--repository is required"));
const out = value("--vectors") ? path.resolve(value("--vectors")) : null;
const seed = value("--seed") ? path.resolve(value("--seed")) : null;
const usageLog = value("--usage-log") ?? null;
const log = (r) => usageLog && appendFileSync(usageLog, `${JSON.stringify({ at: new Date().toISOString(), ...r })}\n`);


/** The repository's committed corpus policy (comforge.knowledge.json at the base ref), as the
 * published checkout knowledge reads it; the package default when the file is absent. */
function repositoryPolicy(root) {
  const r = spawnSync("git", ["show", "refs/remotes/origin/main:comforge.knowledge.json"], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) return DEFAULT_POLICY;
  const record = JSON.parse(r.stdout);
  return record.policy === undefined ? DEFAULT_POLICY : parsePolicy(record.policy);
}

let embedder = null;
if (out) {
  if (seed && existsSync(seed)) copyFileSync(seed, out);
  const url = process.env.BENCH_EMBED_URL;
  const key = process.env.BENCH_EMBED_KEY;
  const maxCalls = Number(process.env.BENCH_EMBED_MAX_CALLS);
  const maxTokens = Number(process.env.BENCH_EMBED_MAX_TOKENS);
  if (!url || !key || !Number.isInteger(maxCalls) || !Number.isInteger(maxTokens)) fail("--vectors needs BENCH_EMBED_URL, _KEY, _MAX_CALLS and _MAX_TOKENS");
  let calls = 0;
  let tokens = 0;
  embedder = {
    model: EMBEDDING_MODEL,
    dimensions: STORED_DIMENSIONS,
    async embed(inputs, options = {}) {
      const estimate = Math.ceil(inputs.reduce((n, s) => n + s.length, 0) / 3);
      if (calls + 1 > maxCalls || tokens + estimate > maxTokens) {
        log({ kind: "embedding-refused", reason: "cap", inputs: inputs.length, estimate, calls, tokens });
        throw new Error("embedding cap reached");
      }
      calls++;
      tokens += estimate;
      const res = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ model: EMBEDDING_MODEL, input: inputs, dimensions: STORED_DIMENSIONS }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
      });
      const body = res.ok ? await res.json() : null;
      log({ kind: "embedding", inputs: inputs.length, chars: inputs.reduce((n, s) => n + s.length, 0), tokens: body?.usage?.prompt_tokens ?? null, status: res.status });
      if (!res.ok || !Array.isArray(body?.data)) throw new Error(`embedding provider http ${res.status}`);
      return body.data.map((d) => Float32Array.from(d.embedding));
    },
  };
}

const started = Date.now();
const service = createKnowledgeService({
  startDir: repository,
  sqlite: await runtimeSqlite(),
  policy: repositoryPolicy(repository),
  embedder,
  ...(out ? { vectorFile: out } : {}),
});
const status = service.status();
log({ kind: "index", ms: Date.now() - started, documents: status.index?.documents ?? null, sections: status.index?.sections ?? null, head: status.freshness?.indexedHead ?? null });
if (embedder) {
  const t = Date.now();
  const result = await service.embed();
  log({ kind: "vectors", ms: Date.now() - t, result });
}
service.close();
process.stdout.write(`${JSON.stringify({ ok: true, documents: status.index?.documents ?? null, sections: status.index?.sections ?? null })}\n`);
