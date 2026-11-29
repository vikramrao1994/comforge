/**
 * The knowledge service: the one entry point the SDK, the CLI and the MCP tools share.
 * Transport-free: no stdio, no process.exit, no console output on success. Each read
 * validates its input, brings the index up to date with the worktree, queries, and
 * validates its own output against the published contract before returning it.
 *
 * Read-only with respect to everything authoritative: it reads Git and Markdown and
 * writes only the derived index file.
 */

import path from "node:path";
import {
  type Freshness,
  type GetInput,
  GetInputSchema,
  type GetOutput,
  GetOutputSchema,
  type SearchInput,
  SearchInputSchema,
  type SearchOutput,
  SearchOutputSchema,
  type StatusOutput,
  StatusOutputSchema,
} from "./contracts.ts";
import { databaseBytes, ensureFresh, type RefreshResult, rebuildIndex } from "./indexer.ts";
import { PARSER_VERSION } from "./parseDocument.ts";
import { assertPolicy, DEFAULT_POLICY, type KnowledgePolicy, policyDigest } from "./policy.ts";
import { type RepositoryIdentity, readHead, resolveRepository } from "./repository.ts";
import { retrieveDocument } from "./retrieve.ts";
import { DEFAULT_RANKING, searchIndex } from "./search.ts";
import { STORED_FORMAT } from "./semantic/chunks.ts";
import type { Embedder } from "./semantic/embedder.ts";
import {
  type EmbedPlan,
  type EmbedResult,
  embedIndex,
  planEmbedding,
} from "./semantic/embedIndex.ts";
import { type HybridMode, hybridSearchIndex } from "./semantic/hybridSearch.ts";
import { createQueryEmbedder } from "./semantic/queryEmbedder.ts";
import { loadSemanticIndex, type SemanticIndex } from "./semantic/semanticIndex.ts";
import { KnowledgeError, type SqliteOpener } from "./sqlite.ts";
import { type IndexDatabase, openIndexDatabase, SCHEMA_VERSION } from "./store/database.ts";
import { readIndexCounts, readIndexStamp, readLastRun } from "./store/queries.ts";
import { openWritableVectorStore, type VectorStore } from "./store/vectorStore.ts";

/** Default vector file, beside the default index file. */
export const VECTOR_FILE = path.join(".comforge", "knowledge", "vectors.sqlite");

export interface KnowledgeService {
  readonly identity: RepositoryIdentity;
  readonly policyDigest: string;
  /** Lexical search: the deterministic baseline and the hybrid path's exact fallback. */
  search(input: SearchInput): SearchOutput;
  /** Hybrid search; the lexical ranking whenever vectors or the embedder are unavailable. */
  searchHybrid(input: SearchInput): Promise<SearchOutput>;
  /** Last hybrid call's mode, for adapters and tests (not part of the tool contract). */
  lastSearchMode(): HybridMode | null;
  /** Vector coverage and the estimated cost of embedding what is missing; no provider call. */
  embedPlan(): EmbedPlan;
  /** Embed new or changed sections and delete orphaned vectors, within a budget. */
  embed(options?: {
    budgetUsd?: number;
    onBatch?: (done: number, total: number) => void;
  }): Promise<EmbedResult>;
  get(input: GetInput): GetOutput;
  status(): StatusOutput;
  refresh(): RefreshResult;
  rebuild(): RefreshResult;
  close(): void;
}

export interface KnowledgeServiceOptions {
  /** Any directory inside the worktree to index. */
  startDir: string;
  /** The runtime's SQLite opener, e.g. from `@comforge/knowledge/runtime`. */
  sqlite: SqliteOpener;
  policy?: KnowledgePolicy;
  /** Absolute path of the index file; default `.comforge/knowledge/index.sqlite` in the worktree. */
  indexFile?: string;
  /** Absolute path of the vector file; default beside the index. */
  vectorFile?: string;
  /** Without an embedder every search is lexical and no provider is ever contacted. */
  embedder?: Embedder | null;
  /** True forces the lexical ranking even when vectors and an embedder exist. */
  semanticDisabled?: boolean;
  /**
   * When refreshing fails and an older index exists: false (default) refuses with
   * `index-stale`; true answers from the older index, labelled `stale` with the error.
   */
  allowStale?: boolean;
}

export function createKnowledgeService(options: KnowledgeServiceOptions): KnowledgeService {
  const policy = assertPolicy(options.policy ?? DEFAULT_POLICY);
  const digest = policyDigest(policy);
  const identity = resolveRepository(options.startDir);
  let index: IndexDatabase | null = null;
  const open = (): IndexDatabase => {
    index ??= openIndexDatabase(identity, {
      sqlite: options.sqlite,
      policyDigest: digest,
      file: options.indexFile,
    });
    return index;
  };
  const fresh = (): Freshness => {
    const { freshness } = ensureFresh(open(), identity, policy);
    if (freshness.status === "stale" && !options.allowStale)
      throw new KnowledgeError(
        "index-stale",
        `the knowledge index could not be refreshed: ${freshness.error ?? "unknown error"}`,
      );
    return freshness;
  };

  const embedder = options.embedder ?? null;
  const embedQuery = createQueryEmbedder(embedder);
  let store: VectorStore | null = null;
  const vectors = (): VectorStore => {
    store ??= openWritableVectorStore(
      options.sqlite,
      options.vectorFile ?? path.join(identity.root, VECTOR_FILE),
      STORED_FORMAT,
    );
    return store;
  };
  let semanticCache: { stamp: string; index: SemanticIndex } | null = null;
  const semantic = (): SemanticIndex | null => {
    if (!embedder) return null;
    try {
      const v = vectors();
      const stamp = `${readIndexStamp(open().db)}|${v.count()}`;
      if (semanticCache?.stamp !== stamp)
        semanticCache = { stamp, index: loadSemanticIndex(open().db, v) };
      return semanticCache.index;
    } catch {
      return null;
    }
  };
  let lastMode: HybridMode | null = null;

  return {
    identity,
    policyDigest: digest,
    search(input) {
      const request = SearchInputSchema.parse(input);
      const freshness = fresh();
      return SearchOutputSchema.parse(
        searchIndex(open().db, request, freshness, DEFAULT_RANKING, policy),
      );
    },
    async searchHybrid(input) {
      const request = SearchInputSchema.parse(input);
      const freshness = fresh();
      const { output, mode } = await hybridSearchIndex(open().db, request, freshness, {
        semantic,
        embedQuery,
        disabled: options.semanticDisabled === true,
        policy,
      });
      lastMode = mode;
      return SearchOutputSchema.parse(output);
    },
    lastSearchMode: () => lastMode,
    embedPlan() {
      fresh();
      return planEmbedding(open().db, vectors());
    },
    async embed(embedOptions = {}) {
      if (!embedder) throw new Error("no embedding provider is configured");
      fresh();
      const result = await embedIndex(open().db, vectors(), embedder, embedOptions);
      semanticCache = null;
      return result;
    },
    get(input) {
      const request = GetInputSchema.parse(input);
      const freshness = fresh();
      return GetOutputSchema.parse(retrieveDocument(open().db, request, freshness));
    },
    status() {
      const freshness = fresh();
      const { db, file } = open();
      const head = (() => {
        try {
          return readHead(identity.root);
        } catch {
          return { head: null, branch: null, detached: false };
        }
      })();
      const run = readLastRun(db);
      return StatusOutputSchema.parse({
        kind: "status",
        freshness,
        repository: {
          root: identity.root,
          worktreeGitDir: identity.worktreeGitDir,
          commonGitDir: identity.commonGitDir,
          ...head,
        },
        index: {
          databaseBytes: databaseBytes(file),
          schemaVersion: SCHEMA_VERSION,
          parserVersion: PARSER_VERSION,
          ...readIndexCounts(db),
        },
        lastRun: run
          ? {
              id: run.id,
              kind: run.kind,
              status: run.status,
              startedAt: run.started_at,
              finishedAt: run.finished_at,
              durationMs: run.duration_ms === null ? null : Math.round(run.duration_ms),
              head: run.head,
              discovered: run.discovered,
              added: run.added,
              updated: run.updated,
              metadataUpdated: run.metadata_updated,
              removed: run.removed,
              unchanged: run.unchanged,
              renamed: run.renamed,
              parseFallbacks: run.parse_fallbacks,
              exclusions: JSON.parse(run.exclusions_json) as Record<string, number>,
              error: run.error,
            }
          : null,
      });
    },
    refresh() {
      return ensureFresh(open(), identity, policy);
    },
    rebuild() {
      return rebuildIndex(open(), identity, policy);
    },
    close() {
      index?.db.close();
      index = null;
      store?.close();
      store = null;
      semanticCache = null;
    },
  };
}
