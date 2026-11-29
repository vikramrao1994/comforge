/**
 * Precise retrieval: outline, selected sections, or a bounded full document.
 *
 * Selectors resolve ONLY against indexed rows — a path is looked up in the
 * `document` table, never read from disk — so nothing outside the discovery
 * allowlist is reachable, and "not found" says nothing about the filesystem.
 * A ticket with more than one document is returned as `ambiguous` with its
 * candidates; nothing is chosen silently.
 */
import { type Freshness, type GetOutput, type GetRequest } from "./contracts.ts";
import type { KnowledgeDatabase as Database } from "./sqlite.ts";
export declare function retrieveDocument(db: Database, request: GetRequest, freshness: Freshness): GetOutput;
