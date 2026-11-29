/**
 * Deterministic engineering-document search.
 *
 * Ranking, in order of precedence:
 *   1. exact tiers — a document whose OWN ticket id (H1 or filename) is in the query,
 *      then a document whose filename contains it, then an exact path;
 *   2. reciprocal-rank fusion of two BM25 lists: document-level fields (path words,
 *      title, verdict line) and section-level text (heading weighted over body),
 *      the section list grouped to its best section per document;
 *   3. ties: most recently committed first (later reports in an arc supersede
 *      earlier ones), then path.
 *
 * Fusing ranks instead of adding raw BM25 scores keeps the two indexes' different
 * score scales from deciding the order. Query words are OR-ed: a natural-language
 * query rarely has every word in one section. No synonym list or query-specific rule
 * exists here, so the frozen evaluation measures the method, not a tuned dictionary.
 */
import { type DocumentProvenance, type Freshness, type SearchHit, type SearchOutput, type SearchRequest } from "./contracts.ts";
import { type KnowledgePolicy } from "./policy.ts";
import type { KnowledgeDatabase as Database } from "./sqlite.ts";
import { type DocumentFilter, type DocumentRow, type SectionCandidate } from "./store/queries.ts";
export interface ParsedQuery {
    terms: string[];
    phrases: string[];
    tickets: string[];
    path: string | null;
}
export declare function parseQuery(raw: string, policy?: KnowledgePolicy): ParsedQuery;
/**
 * The only producer of FTS5 MATCH strings. Tokens contain letters, digits and
 * underscores only, and each is double-quoted, so no FTS operator or column filter
 * can be injected. Returns null when nothing is searchable.
 */
export declare function buildMatchExpression(query: ParsedQuery): string | null;
export declare function toProvenance(row: DocumentRow): DocumentProvenance;
/**
 * Ranking components. Not part of the public contract: an evaluation harness toggles
 * them for an ablation, and `DEFAULT_RANKING` is the variant a pre-registered rule selected.
 */
export interface RankingOptions {
    /** Fuse the document-level BM25 list (path words, title, verdict) with the section list. */
    documentList: boolean;
    /** Add passage-level IDF coordination. */
    coverage: boolean;
}
/**
 * Both components OFF by evidence: in the ablation that fixed them, neither
 * improved the holdout set, and the document list cost a frozen and a holdout query
 * (selection rule: holdout, then frozen, then fewest components). They remain only so
 * the harness can re-run the ablation; do not enable one without re-running it.
 */
export declare const DEFAULT_RANKING: RankingOptions;
/** The document filter a search request implies; shared with the hybrid path. */
export declare function toDocumentFilter(request: SearchRequest): DocumentFilter;
export declare function searchIndex(db: Database, request: SearchRequest, freshness: Freshness, ranking?: RankingOptions, policy?: KnowledgePolicy): SearchOutput;
export interface RankedEntry {
    path: string;
    score: number;
    matchedBy: Set<SearchHit["matchedBy"][number]>;
}
/**
 * Turn an ordered document list into the published `SearchOutput`: provenance, the matched
 * sections (lexical matches, else a semantic best section, else the document's first
 * sections), and the response-size bound. Shared by the lexical and hybrid paths so both
 * return the same contract.
 */
export declare function materializeSearchOutput(db: Database, request: SearchRequest, freshness: Freshness, query: ParsedQuery, ordered: readonly RankedEntry[], sectionsByPath: ReadonlyMap<string, SectionCandidate[]>, docs?: Map<string, DocumentRow>, semanticSections?: ReadonlyMap<string, number>): SearchOutput;
