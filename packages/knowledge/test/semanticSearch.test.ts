/**
 * Hybrid search: exact-match invariants, hybrid recall, the exact lexical fallback, vector
 * freshness and corruption, corpus and redaction boundaries before the embedder, and
 * local/bundle parity. A deterministic fake embedder stands in for a provider (synonyms share
 * a vector bucket, so a paraphrase can match semantically without sharing a word); no test
 * reaches a network.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKnowledgeBundle, type KnowledgeBundle, openKnowledgeBundle } from "../src/bundle.ts";
import { SearchOutputSchema } from "../src/contracts.ts";
import {
  buildBundleVectors,
  buildSectionChunks,
  bundleVectorsFileFor,
  chunkKey,
  createQueryEmbedder,
  decodeVector,
  EmbedBudgetExceededError,
  type Embedder,
  EmbeddingProviderError,
  encodeVector,
  fuseRanks,
  NATIVE_DIMENSIONS,
  openWritableVectorStore,
  STORED_FORMAT,
  shortenAndNormalize,
} from "../src/semantic/index.ts";
import { createKnowledgeService, VECTOR_FILE } from "../src/service.ts";
import {
  cleanupStack,
  createDocsFixture,
  type DocsFixture,
  sqlite,
  TEST_POLICY,
} from "./fixtureRepo.ts";

const cleanups = cleanupStack();
afterEach(() => cleanups.run());

// Built at run time so no secret-shaped literal is stored in this file.
const SECRET = `sk-ant-${"QwErTy".repeat(5)}`;

/** Words in one group map to one bucket: "evict" and "discarding" become the same concept. */
const SYNONYMS: Record<string, string> = {
  discard: "evict",
  discarding: "evict",
  discards: "evict",
  evicts: "evict",
  evicting: "evict",
  purge: "evict",
  concurrent: "parallel",
  simultaneous: "parallel",
  jobs: "worker",
  job: "worker",
  tasks: "worker",
  task: "worker",
  workers: "worker",
};
function bucket(word: string): number {
  const w = SYNONYMS[word] ?? word;
  let h = 2166136261;
  for (const ch of w) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % NATIVE_DIMENSIONS;
}
function fakeVector(text: string): Float32Array {
  const v = new Float32Array(NATIVE_DIMENSIONS);
  for (const w of text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((x) => x.length > 2))
    v[bucket(w)] = (v[bucket(w)] ?? 0) + 1;
  return shortenAndNormalize(v, NATIVE_DIMENSIONS);
}
function fakeEmbedder(log: string[] = []): Embedder {
  return {
    model: STORED_FORMAT.model,
    dimensions: NATIVE_DIMENSIONS,
    async embed(inputs) {
      log.push(...inputs);
      return inputs.map(fakeVector);
    },
  };
}
const failingEmbedder = (reason: EmbeddingProviderError["reason"]): Embedder => ({
  model: STORED_FORMAT.model,
  dimensions: NATIVE_DIMENSIONS,
  async embed() {
    throw new EmbeddingProviderError(reason, reason === "http" ? 500 : null);
  },
});

let fx: DocsFixture;
const CACHE = "docs/work/WIDGET-020-report.md";
const BILLING = "docs/work/GLOBEX-021-report.md";
const ARCHIVED = "docs/work/archive/TEST-022-report.md";
const PARAPHRASE = "concurrent jobs discarding";

function seed(f: DocsFixture) {
  f.write(
    CACHE,
    "# WIDGET-020 — Private caches\n\n## Verdict\n\n**A — SHIP**\n\n## Findings\n\nSeveral worker tasks sharing one cache evict each other's entries; each task now owns a private cache.\n",
  );
  f.write(
    BILLING,
    `# GLOBEX-021 — Invoice safety\n\n## Verdict\n\n**D — RETAIN EXISTING**\n\n## Findings\n\nInvoices must never be re-issued. Token ${SECRET} was found in a log and rotated.\n`,
  );
  f.write(
    ARCHIVED,
    "# TEST-022 — Old\n\n## Findings\n\nParallel worker evict notes from ancient history.\n",
  );
  f.write("docs/scratch/raw.md", "# Raw\n\nsimultaneous jobs discarding scratchlogzq\n");
  f.write(
    "notes/private-caches.md",
    "# Private caches\n\nWhy every task runs with its own cache.\n",
  );
  f.commitAll("seed");
}

beforeEach(() => {
  fx = createDocsFixture();
  cleanups.defer(() => fx.cleanup());
  seed(fx);
});

function local(
  options: { embedder?: Embedder | null; semanticDisabled?: boolean; root?: string } = {},
) {
  const service = createKnowledgeService({
    startDir: options.root ?? fx.root,
    sqlite,
    policy: TEST_POLICY,
    embedder: options.embedder === undefined ? fakeEmbedder() : options.embedder,
    semanticDisabled: options.semanticDisabled,
  });
  cleanups.defer(() => service.close());
  return service;
}

const paths = (out: { results: { document: { path: string } }[] }) =>
  out.results.map((r) => r.document.path);

describe("format, codec and fusion", () => {
  test("a vector key changes with model, dimensions, encoding or input contract", () => {
    const base = chunkKey("text");
    expect(chunkKey("text", { ...STORED_FORMAT, model: "other" })).not.toBe(base);
    expect(chunkKey("text", { ...STORED_FORMAT, dimensions: 512 })).not.toBe(base);
    expect(chunkKey("text", { ...STORED_FORMAT, encoding: "f32" })).not.toBe(base);
    expect(chunkKey("text", { ...STORED_FORMAT, contract: "v2" })).not.toBe(base);
    expect(chunkKey("text")).toBe(base);
  });

  test("long sections are windowed with overlap and keep their heading context", () => {
    const body = "x".repeat(13_000);
    const chunks = buildSectionChunks([
      { id: 1, path: "a.md", title: "T", heading_path: "T > H", body },
    ]);
    expect(chunks.length).toBe(3);
    for (const c of chunks) expect(c.text.startsWith("T\nT > H\n\n")).toBe(true);
  });

  test("int8 encoding round-trips to a near-identical unit vector; malformed bytes decode to null", () => {
    const v = fakeVector("private cache worker evict entries");
    const back = decodeVector(encodeVector(v, "i8"), "i8", NATIVE_DIMENSIONS) as Float32Array;
    let dot = 0;
    for (let i = 0; i < v.length; i++) dot += (v[i] ?? 0) * (back[i] ?? 0);
    expect(dot).toBeGreaterThan(0.999);
    expect(decodeVector(new Uint8Array(10), "i8", NATIVE_DIMENSIONS)).toBeNull();
    expect(decodeVector(new Uint8Array(10), "f32", NATIVE_DIMENSIONS)).toBeNull();
  });

  test("fusion ties break by lexical rank, then path — deterministic", () => {
    const fused = fuseRanks(["a", "b"], ["b", "c"], 10).map((f) => f.path);
    expect(fused).toEqual(["b", "a", "c"]);
    expect(fuseRanks(["x"], ["y"], 10).map((f) => f.path)).toEqual(["x", "y"]);
  });
});

describe("hybrid search through the local service", () => {
  test("exact ticket and path lookups stay rank 1", async () => {
    const service = local();
    await service.embed();
    expect(paths(await service.searchHybrid({ query: "GLOBEX-021" }))[0]).toBe(BILLING);
    expect(paths(await service.searchHybrid({ query: "GLOBEX-021 worker evict" }))[0]).toBe(
      BILLING,
    );
    expect(paths(await service.searchHybrid({ query: CACHE }))[0]).toBe(CACHE);
  });

  test("a paraphrase with no shared word is found semantically", async () => {
    const service = local();
    await service.embed();
    expect(paths(service.search({ query: PARAPHRASE }))).not.toContain(CACHE);
    const out = await service.searchHybrid({ query: PARAPHRASE });
    expect(service.lastSearchMode()).toBe("hybrid");
    expect(paths(out)[0]).toBe(CACHE);
    const hit = out.results[0];
    expect(hit?.matchedBy).toEqual(["section"]);
    expect(hit?.sections[0]?.lines.start).toBeGreaterThan(0);
    expect(SearchOutputSchema.safeParse(out).success).toBe(true);
  });

  test("provider failure, no embedder or no vectors return exactly the lexical result", async () => {
    const seeded = local();
    await seeded.embed();
    seeded.close();
    const query = "worker tasks private cache";
    for (const embedder of [
      failingEmbedder("http"),
      failingEmbedder("timeout"),
      failingEmbedder("rate_limited"),
      failingEmbedder("not_configured"),
      null,
    ]) {
      const service = local({ embedder });
      const hybrid = await service.searchHybrid({ query });
      const lexical = service.search({ query });
      expect({ ...hybrid, freshness: null }).toEqual({ ...lexical, freshness: null });
      expect(service.lastSearchMode()).toBe("lexical");
    }

    const fresh = createDocsFixture();
    cleanups.defer(() => fresh.cleanup());
    seed(fresh);
    const empty = local({ root: fresh.root });
    await empty.searchHybrid({ query });
    expect(empty.lastSearchMode()).toBe("lexical");
  });

  test("the kill switch forces the lexical ranking even with vectors and an embedder", async () => {
    const seeded = local();
    await seeded.embed();
    seeded.close();

    const service = local({ semanticDisabled: true });
    expect(paths(await service.searchHybrid({ query: PARAPHRASE }))).not.toContain(CACHE);
    expect(service.lastSearchMode()).toBe("lexical");
    expect(paths(await local().searchHybrid({ query: PARAPHRASE }))).toContain(CACHE);
  });

  test("filter-only requests never call the provider", async () => {
    const log: string[] = [];
    const service = local({ embedder: fakeEmbedder(log) });
    await service.embed();
    log.length = 0;
    await service.searchHybrid({ query: "", docType: ["report"] });
    await service.searchHybrid({ query: "   " });
    expect(log).toEqual([]);
  });

  test("semantic results honour filters and never include archived documents by default", async () => {
    const service = local();
    await service.embed();
    const out = await service.searchHybrid({ query: PARAPHRASE, pathPrefix: "notes/" });
    expect(paths(out).every((p) => p.startsWith("notes/"))).toBe(true);
    expect(paths(await service.searchHybrid({ query: PARAPHRASE }))).not.toContain(ARCHIVED);
    // Archived text is never embedded; it is reachable only through the lexical ranking.
    const lexicalQuery = "ancient history";
    expect(paths(await service.searchHybrid({ query: lexicalQuery }))).not.toContain(ARCHIVED);
    const withArchive = await service.searchHybrid({ query: lexicalQuery, includeArchive: true });
    expect(paths(withArchive)).toContain(ARCHIVED);
  });

  test("only allowlisted, redacted, non-archive section text reaches the provider", async () => {
    const log: string[] = [];
    const service = local({ embedder: fakeEmbedder(log) });
    await service.embed();
    const sent = log.join("\n");
    expect(sent).not.toContain(SECRET);
    expect(sent).toContain("[REDACTED:anthropic-key]");
    expect(sent).not.toContain("scratchlogzq");
    expect(sent).not.toContain("ancient history");
    expect(sent).toContain("private cache");
  });

  test("a query is the only other text the provider sees, and with a bounded timeout", async () => {
    const calls: Array<{ inputs: readonly string[]; timeoutMs?: number }> = [];
    const recording: Embedder = {
      ...fakeEmbedder(),
      async embed(inputs, options) {
        calls.push({ inputs, timeoutMs: options?.timeoutMs });
        return inputs.map(fakeVector);
      },
    };
    const service = local({ embedder: recording });
    await service.embed();
    calls.length = 0;
    await service.searchHybrid({ query: PARAPHRASE });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.inputs).toEqual([PARAPHRASE]);
    expect(calls[0]?.timeoutMs).toBeGreaterThan(0);
  });

  test("edited sections are re-embedded incrementally and their old vectors removed", async () => {
    const service = local();
    const first = await service.embed();
    expect(first.embedded).toBeGreaterThan(0);
    expect(service.embedPlan().missing).toBe(0);
    fx.write(
      CACHE,
      "# WIDGET-020 — Private caches\n\n## Findings\n\nEach task gets a fresh memory region.\n",
    );
    const stale = service.embedPlan();
    expect(stale.missing).toBeGreaterThan(0);
    expect(stale.missing).toBeLessThan(first.chunks);
    // Before re-embedding, the edited document is still served — lexically.
    expect(paths(await service.searchHybrid({ query: "fresh memory region" }))).toContain(CACHE);
    const second = await service.embed();
    expect(second.embedded).toBe(stale.missing);
    expect(second.removedOrphans).toBeGreaterThan(0);
    expect(service.embedPlan().missing).toBe(0);
  });

  test("an over-budget run sends nothing", async () => {
    const log: string[] = [];
    const service = local({ embedder: fakeEmbedder(log) });
    await expect(service.embed({ budgetUsd: 0 })).rejects.toBeInstanceOf(EmbedBudgetExceededError);
    expect(log).toEqual([]);
  });

  test("embedding without an embedder is refused", async () => {
    const service = local({ embedder: null });
    await expect(service.embed()).rejects.toThrow("no embedding provider");
  });

  test("an embedder whose dimensions differ from the stored format is refused before any call", async () => {
    const log: string[] = [];
    const service = local({ embedder: { ...fakeEmbedder(log), dimensions: 512 } });
    await expect(service.embed()).rejects.toThrow("dimensions");
    expect(log).toEqual([]);
  });

  test("a corrupt vector file is recreated and search degrades to lexical, never errors", async () => {
    const service = local();
    service.refresh();
    const vectorFile = join(fx.root, VECTOR_FILE);
    mkdirSync(join(vectorFile, ".."), { recursive: true });
    writeFileSync(vectorFile, "this is not a database");
    const query = "worker tasks private cache";
    const out = await service.searchHybrid({ query });
    expect({ ...out, freshness: null }).toEqual({ ...service.search({ query }), freshness: null });
    await service.embed();
    expect(paths(await service.searchHybrid({ query: PARAPHRASE }))[0]).toBe(CACHE);
  });

  test("a store written in another format is reset, never mixed", () => {
    const dir = mkdtempSync(join(tmpdir(), "comforge-knowledge-vectors-"));
    cleanups.defer(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "mixed.sqlite");
    const a = openWritableVectorStore(sqlite, file, STORED_FORMAT);
    a.put([{ key: "k", bytes: new Uint8Array(4 + NATIVE_DIMENSIONS) }]);
    expect(a.count()).toBe(1);
    a.close();
    const same = openWritableVectorStore(sqlite, file, STORED_FORMAT);
    expect(same.count()).toBe(1);
    same.close();
    const b = openWritableVectorStore(sqlite, file, { ...STORED_FORMAT, dimensions: 512 });
    expect(b.count()).toBe(0);
    b.close();
  });

  test("an explicit vectorFile is used instead of the default location", async () => {
    const dir = mkdtempSync(join(tmpdir(), "comforge-knowledge-vectors-"));
    cleanups.defer(() => rmSync(dir, { recursive: true, force: true }));
    const vectorFile = join(dir, "custom-vectors.sqlite");
    const service = createKnowledgeService({
      startDir: fx.root,
      sqlite,
      policy: TEST_POLICY,
      embedder: fakeEmbedder(),
      vectorFile,
    });
    cleanups.defer(() => service.close());
    await service.embed();
    expect(existsSync(vectorFile)).toBe(true);
    expect(existsSync(join(fx.root, VECTOR_FILE))).toBe(false);
  });
});

describe("query embedding bounds", () => {
  test("the per-minute cap and every provider error yield null", async () => {
    let t = 0;
    const embed = createQueryEmbedder(fakeEmbedder(), { perMinute: 2, now: () => t });
    expect(await embed("a")).not.toBeNull();
    expect(await embed("b")).not.toBeNull();
    expect(await embed("c")).toBeNull();
    t = 61_000;
    expect(await embed("d")).not.toBeNull();
    for (const reason of [
      "contract",
      "http",
      "timeout",
      "network",
      "rate_limited",
      "not_configured",
    ] as const)
      expect(await createQueryEmbedder(failingEmbedder(reason))("x")).toBeNull();
    expect(await createQueryEmbedder(null)("x")).toBeNull();
  });

  test("a provider error carries a failure class and status, never a body", () => {
    const error = new EmbeddingProviderError("http", 503);
    expect(error.reason).toBe("http");
    expect(error.status).toBe(503);
    expect(error.message).toBe("embedding provider http (503)");
    expect(new EmbeddingProviderError("timeout").status).toBeNull();
  });
});

describe("bundle vectors", () => {
  const REPOSITORY = "acme/widgets";
  let dir: string;
  let out: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "comforge-knowledge-bundlevec-"));
    cleanups.defer(() => rmSync(dir, { recursive: true, force: true }));
    out = join(dir, "bundle.sqlite");
    build();
  });

  function build() {
    return buildKnowledgeBundle({
      root: fx.root,
      repository: REPOSITORY,
      revision: "HEAD",
      policy: TEST_POLICY,
      sqlite,
      outFile: out,
    });
  }

  function open(embedder: Embedder | null = fakeEmbedder()): KnowledgeBundle {
    const bundle = openKnowledgeBundle({
      file: out,
      sqlite,
      policy: TEST_POLICY,
      expect: { repository: REPOSITORY },
      embedder,
    });
    cleanups.defer(() => bundle.close());
    return bundle;
  }

  test("vectors built from the bundle give the same ranking as the local hybrid search", async () => {
    const manifest = await buildBundleVectors(
      sqlite,
      out,
      bundleVectorsFileFor(out),
      fakeEmbedder(),
    );
    expect(manifest.embedding.embedded).toBeGreaterThan(0);
    expect(manifest.revision).toBe(fx.head());
    const service = local();
    await service.embed();
    const handle = open();
    for (const query of [PARAPHRASE, "WIDGET-020", "invoice safety"]) {
      const r = paths(await handle.searchHybrid({ query }));
      // Every fixture document is in the bundle corpus, so the two rankings must be identical.
      expect(r).toEqual(paths(await service.searchHybrid({ query })));
    }
  });

  test("a bundle with verified vectors answers a paraphrase that lexical search misses", async () => {
    await buildBundleVectors(sqlite, out, bundleVectorsFileFor(out), fakeEmbedder());
    const handle = open();
    expect(paths(handle.search({ query: PARAPHRASE }))).not.toContain(CACHE);
    expect(paths(await handle.searchHybrid({ query: PARAPHRASE }))[0]).toBe(CACHE);
    const freshness = (await handle.searchHybrid({ query: PARAPHRASE }, { referenceHead: null }))
      .freshness;
    expect(freshness.status).toBe("unknown");
  });

  test("only bundle-corpus, redacted section text reaches the provider when building vectors", async () => {
    fx.write("wiki/page.md", "# Wiki page\n\nwikivectorzq\n");
    fx.commitAll("wiki");
    build();
    const log: string[] = [];
    await buildBundleVectors(sqlite, out, bundleVectorsFileFor(out), fakeEmbedder(log));
    const sent = log.join("\n");
    expect(sent).not.toContain(SECRET);
    expect(sent).not.toContain("wikivectorzq");
    expect(sent).not.toContain("scratchlogzq");
  });

  test("a seed store's identical vectors are reused, so only differing text reaches the provider", async () => {
    const service = local();
    await service.embed();
    service.close();
    const seedStore = openWritableVectorStore(sqlite, join(fx.root, VECTOR_FILE), STORED_FORMAT);
    const log: string[] = [];
    const manifest = await buildBundleVectors(
      sqlite,
      out,
      bundleVectorsFileFor(out),
      fakeEmbedder(log),
      { seed: seedStore },
    );
    seedStore.close();
    expect(manifest.embedding.chunks).toBeGreaterThan(0);
    expect(manifest.seeded).toBe(manifest.embedding.chunks);
    expect(log).toEqual([]);
    expect(manifest.embedding.embedded).toBe(0);
  });

  test("an over-budget vector build sends nothing and leaves no vectors file", async () => {
    const log: string[] = [];
    await expect(
      buildBundleVectors(sqlite, out, bundleVectorsFileFor(out), fakeEmbedder(log), {
        budgetUsd: 0,
      }),
    ).rejects.toBeInstanceOf(EmbedBudgetExceededError);
    expect(log).toEqual([]);
    expect(existsSync(bundleVectorsFileFor(out))).toBe(false);
  });

  test("missing, corrupt or other-revision vectors leave the bundle healthy and lexical", async () => {
    const query = "worker tasks private cache";
    const lexical = open().search({ query });
    expect({ ...(await open().searchHybrid({ query })), freshness: null }).toEqual({
      ...lexical,
      freshness: null,
    });
    writeFileSync(bundleVectorsFileFor(out), "garbage");
    const corrupt = open();
    expect(corrupt.health).toBe("healthy");
    expect({ ...(await corrupt.searchHybrid({ query })), freshness: null }).toEqual({
      ...lexical,
      freshness: null,
    });
    // Vectors built for another revision are ignored.
    await buildBundleVectors(sqlite, out, bundleVectorsFileFor(out), fakeEmbedder());
    fx.write("docs/work/FOO-023-report.md", "# FOO-023 — New\n\nAnother revision.\n");
    fx.commitAll("next");
    build();
    const other = open();
    expect({ ...(await other.searchHybrid({ query: PARAPHRASE })), freshness: null }).toEqual({
      ...other.search({ query: PARAPHRASE }),
      freshness: null,
    });
    expect(existsSync(bundleVectorsFileFor(out))).toBe(true);
  });
});
