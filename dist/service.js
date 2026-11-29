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
import { GetInputSchema, GetOutputSchema, SearchInputSchema, SearchOutputSchema, StatusOutputSchema, } from "./contracts.js";
import { databaseBytes, ensureFresh, rebuildIndex } from "./indexer.js";
import { PARSER_VERSION } from "./parseDocument.js";
import { assertPolicy, DEFAULT_POLICY, policyDigest } from "./policy.js";
import { readHead, resolveRepository } from "./repository.js";
import { retrieveDocument } from "./retrieve.js";
import { DEFAULT_RANKING, searchIndex } from "./search.js";
import { STORED_FORMAT } from "./semantic/chunks.js";
import { embedIndex, planEmbedding, } from "./semantic/embedIndex.js";
import { hybridSearchIndex } from "./semantic/hybridSearch.js";
import { createQueryEmbedder } from "./semantic/queryEmbedder.js";
import { loadSemanticIndex } from "./semantic/semanticIndex.js";
import { KnowledgeError } from "./sqlite.js";
import { openIndexDatabase, SCHEMA_VERSION } from "./store/database.js";
import { readIndexCounts, readIndexStamp, readLastRun } from "./store/queries.js";
import { openWritableVectorStore } from "./store/vectorStore.js";
/** Default vector file, beside the default index file. */
export const VECTOR_FILE = path.join(".comforge", "knowledge", "vectors.sqlite");
export function createKnowledgeService(options) {
    const policy = assertPolicy(options.policy ?? DEFAULT_POLICY);
    const digest = policyDigest(policy);
    const identity = resolveRepository(options.startDir);
    let index = null;
    const open = () => {
        index ??= openIndexDatabase(identity, {
            sqlite: options.sqlite,
            policyDigest: digest,
            file: options.indexFile,
        });
        return index;
    };
    const fresh = () => {
        const { freshness } = ensureFresh(open(), identity, policy);
        if (freshness.status === "stale" && !options.allowStale)
            throw new KnowledgeError("index-stale", `the knowledge index could not be refreshed: ${freshness.error ?? "unknown error"}`);
        return freshness;
    };
    const embedder = options.embedder ?? null;
    const embedQuery = createQueryEmbedder(embedder);
    let store = null;
    const vectors = () => {
        store ??= openWritableVectorStore(options.sqlite, options.vectorFile ?? path.join(identity.root, VECTOR_FILE), STORED_FORMAT);
        return store;
    };
    let semanticCache = null;
    const semantic = () => {
        if (!embedder)
            return null;
        try {
            const v = vectors();
            const stamp = `${readIndexStamp(open().db)}|${v.count()}`;
            if (semanticCache?.stamp !== stamp)
                semanticCache = { stamp, index: loadSemanticIndex(open().db, v) };
            return semanticCache.index;
        }
        catch {
            return null;
        }
    };
    let lastMode = null;
    return {
        identity,
        policyDigest: digest,
        search(input) {
            const request = SearchInputSchema.parse(input);
            const freshness = fresh();
            return SearchOutputSchema.parse(searchIndex(open().db, request, freshness, DEFAULT_RANKING, policy));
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
            if (!embedder)
                throw new Error("no embedding provider is configured");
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
                }
                catch {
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
                        exclusions: JSON.parse(run.exclusions_json),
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
