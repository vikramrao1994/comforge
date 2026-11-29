/**
 * The knowledge service: the one entry point the SDK, the CLI and the MCP tools share.
 * Transport-free: no stdio, no process.exit, no console output on success. Each read
 * validates its input, brings the index up to date with the worktree, queries, and
 * validates its own output against the published contract before returning it.
 *
 * Read-only with respect to everything authoritative: it reads Git and Markdown and
 * writes only the derived index file.
 */
import { type GetInput, type GetOutput, type SearchInput, type SearchOutput, type StatusOutput } from "./contracts.ts";
import { type RefreshResult } from "./indexer.ts";
import { type KnowledgePolicy } from "./policy.ts";
import { type RepositoryIdentity } from "./repository.ts";
import type { Embedder } from "./semantic/embedder.ts";
import { type EmbedPlan, type EmbedResult } from "./semantic/embedIndex.ts";
import { type HybridMode } from "./semantic/hybridSearch.ts";
import { type SqliteOpener } from "./sqlite.ts";
/** Default vector file, beside the default index file. */
export declare const VECTOR_FILE: string;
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
export declare function createKnowledgeService(options: KnowledgeServiceOptions): KnowledgeService;
