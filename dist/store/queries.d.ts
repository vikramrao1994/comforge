/**
 * Read-side SQL for the engineering index. Every value is a bound parameter; the
 * only string that reaches `MATCH` is built by `buildMatchExpression()` in
 * `search.ts` from sanitised, double-quoted word tokens — never raw user input.
 */
import { z } from "zod";
import type { KnowledgeDatabase as Database } from "../sqlite.ts";
declare const DocumentRowSchema: z.ZodObject<{
    path: z.ZodString;
    content_oid: z.ZodString;
    head_oid: z.ZodNullable<z.ZodString>;
    git_state: z.ZodEnum<{
        added: "added";
        committed: "committed";
        modified: "modified";
        untracked: "untracked";
    }>;
    title: z.ZodString;
    ticket_id: z.ZodNullable<z.ZodString>;
    ticket_source: z.ZodEnum<{
        filename: "filename";
        h1: "h1";
        h1_filename_conflict: "h1_filename_conflict";
        none: "none";
    }>;
    doc_type: z.ZodString;
    domain: z.ZodString;
    directory: z.ZodString;
    is_archive: z.ZodNumber;
    verdict_text: z.ZodNullable<z.ZodString>;
    verdict_letter: z.ZodNullable<z.ZodString>;
    bytes: z.ZodNumber;
    line_count: z.ZodNumber;
    section_count: z.ZodNumber;
    redaction_count: z.ZodNumber;
    parse_status: z.ZodEnum<{
        fallback: "fallback";
        ok: "ok";
    }>;
    last_commit_oid: z.ZodNullable<z.ZodString>;
    last_commit_date: z.ZodNullable<z.ZodString>;
}, z.core.$strip>;
export type DocumentRow = z.infer<typeof DocumentRowSchema>;
declare const SectionRowSchema: z.ZodObject<{
    id: z.ZodNumber;
    path: z.ZodString;
    ordinal: z.ZodNumber;
    section_key: z.ZodString;
    heading: z.ZodString;
    heading_path: z.ZodString;
    depth: z.ZodNumber;
    start_line: z.ZodNumber;
    end_line: z.ZodNumber;
    bytes: z.ZodNumber;
}, z.core.$strip>;
export type SectionRow = z.infer<typeof SectionRowSchema>;
export interface DocumentFilter {
    docTypes?: readonly string[];
    domains?: readonly string[];
    pathPrefix?: string;
    verdictLetters?: readonly string[];
    hasVerdict?: boolean;
    gitStates?: readonly string[];
    includeArchive: boolean;
    ticket?: string;
}
/** SQL fragment over alias `d` plus its parameters. */
export declare function filterClause(filter: DocumentFilter): {
    sql: string;
    params: (string | number)[];
};
export declare function getDocumentByPath(db: Database, path: string): DocumentRow | null;
export declare function getDocumentsByTicket(db: Database, ticket: string, limit: number): DocumentRow[];
/**
 * The most values one IN list binds. Some SQLite builds lower SQLITE_MAX_VARIABLE_NUMBER (Cloudflare
 * Durable Objects allow 100 per statement), so every list of ids or paths is read in chunks of at
 * most this many; a chunked read returns the same rows as one read.
 */
export declare const MAX_IN_LIST = 100;
export declare function getDocumentsByPaths(db: Database, paths: readonly string[]): Map<string, DocumentRow>;
/** Documents matching filters only (no text query), newest first. */
export declare function listDocumentsByFilter(db: Database, filter: DocumentFilter, limit: number): DocumentRow[];
/** Paths whose own ticket id or filename stem is one of `tickets` (exact tier). */
export declare function findTicketDocuments(db: Database, tickets: readonly string[], filter: DocumentFilter): {
    path: string;
    own: boolean;
}[];
export interface SectionCandidate {
    id: number;
    path: string;
    sectionKey: string;
    heading: string;
    headingPath: string;
    depth: number;
    startLine: number;
    endLine: number;
    score: number;
    snippet: string;
}
export declare function searchSections(db: Database, match: string, filter: DocumentFilter, limit: number): SectionCandidate[];
export declare function searchDocuments(db: Database, match: string, filter: DocumentFilter, limit: number): {
    path: string;
    score: number;
}[];
export interface TermPresence {
    /** Documents containing the term anywhere (sections or document fields) — for IDF. */
    paths: Set<string>;
    /** Section ids containing the term. */
    sections: Set<number>;
    /** Documents whose path words, title or verdict line contain the term. */
    documentFields: Set<string>;
}
export declare function termPresence(db: Database, match: string, filter: DocumentFilter): TermPresence;
export declare function countDocuments(db: Database, filter: DocumentFilter): number;
export declare function listSections(db: Database, path: string): SectionRow[];
export declare function getSectionBodies(db: Database, ids: readonly number[]): Map<number, string>;
export declare function firstSections(db: Database, path: string, preferVerdict: boolean, count: number): SectionRow[];
export interface IndexCounts {
    documents: number;
    sections: number;
    archivedDocuments: number;
    documentsWithTicket: number;
    documentsWithVerdictText: number;
    documentsWithVerdictLetter: number;
    parseFallbacks: number;
    documentsWithRedactions: number;
    byGitState: Record<string, number>;
}
export declare function readIndexCounts(db: Database): IndexCounts;
export interface RunRow {
    id: number;
    kind: string;
    status: string;
    started_at: string;
    finished_at: string | null;
    duration_ms: number | null;
    head: string | null;
    discovered: number;
    added: number;
    updated: number;
    metadata_updated: number;
    removed: number;
    unchanged: number;
    renamed: number;
    parse_fallbacks: number;
    exclusions_json: string;
    error: string | null;
}
export declare function readLastRun(db: Database): RunRow | null;
declare const EmbeddableSectionSchema: z.ZodObject<{
    id: z.ZodNumber;
    path: z.ZodString;
    title: z.ZodString;
    heading_path: z.ZodString;
    body: z.ZodString;
}, z.core.$strip>;
export type EmbeddableSection = z.infer<typeof EmbeddableSectionSchema>;
/**
 * Every section eligible for an embedding: non-archive documents only. Rows come from the
 * index, so they have already passed the discovery allowlist and `redactSecrets()` (and, in
 * a remote bundle, the remote corpus policy and personal-data redaction) — this is the only
 * text that may reach an embedding provider.
 */
export declare function listEmbeddableSections(db: Database): EmbeddableSection[];
/** Paths of the documents a search filter admits (the semantic list honours the same filter). */
export declare function listFilteredPaths(db: Database, filter: DocumentFilter): Set<string>;
export declare function getSectionsByIds(db: Database, ids: readonly number[]): Map<number, SectionRow>;
/** A cheap identity of the index contents: changes whenever a refresh adds, edits or removes. */
export declare function readIndexStamp(db: Database): string;
export {};
