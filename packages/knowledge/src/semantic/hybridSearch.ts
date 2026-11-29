/**
 * Hybrid document search:
 *
 *   1. the lexical exact tiers (own ticket id, filename ticket, exact path) stay first, in
 *      `searchIndex()`'s order — a ticket or path lookup is rank 1 exactly as before;
 *   2. the rest is reciprocal-rank fusion (k = 10) of the lexical section list and the
 *      semantic list (best section-chunk cosine), each capped at 100 documents, both
 *      honouring the request's filters.
 *
 * Exact fallback: whenever the semantic side cannot run — kill switch, no text to embed,
 * no vectors, provider not configured, timeout, error or rate cap — the result is
 * `searchIndex()`'s own output, byte for byte. A failure never widens what is returned.
 */

import type { Freshness, SearchOutput, SearchRequest } from "../contracts.ts";
import { LIMITS } from "../contracts.ts";
import { DEFAULT_POLICY, type KnowledgePolicy } from "../policy.ts";
import {
  buildMatchExpression,
  DEFAULT_RANKING,
  materializeSearchOutput,
  parseQuery,
  type RankedEntry,
  searchIndex,
  toDocumentFilter,
} from "../search.ts";
import type { KnowledgeDatabase as Database } from "../sqlite.ts";
import {
  getDocumentsByPaths,
  listFilteredPaths,
  type SectionCandidate,
  searchSections,
} from "../store/queries.ts";
import { HYBRID_POOL, HYBRID_RRF_K } from "./config.ts";
import type { SemanticIndex } from "./semanticIndex.ts";
import { fuseRanks, shortenAndNormalize } from "./vectorCodec.ts";

/** Returns a unit query vector, or null when the provider is unavailable for any reason. */
export type QueryEmbedder = (query: string) => Promise<Float32Array | null>;

export interface HybridDependencies {
  semantic: () => SemanticIndex | null;
  embedQuery: QueryEmbedder;
  /** The host's kill switch: true forces the lexical ranking. */
  disabled?: boolean;
  policy?: KnowledgePolicy;
}

export type HybridMode = "hybrid" | "lexical";

const SECTION_POOL = 400;

export async function hybridSearchIndex(
  db: Database,
  request: SearchRequest,
  freshness: Freshness,
  deps: HybridDependencies,
): Promise<{ output: SearchOutput; mode: HybridMode }> {
  const policy = deps.policy ?? DEFAULT_POLICY;
  const lexical = searchIndex(db, request, freshness, DEFAULT_RANKING, policy);
  const lexicalOnly = { output: lexical, mode: "lexical" as const };
  if (deps.disabled || !request.query.trim()) return lexicalOnly;
  const semantic = deps.semantic();
  if (!semantic || semantic.coverage.withVectors === 0) return lexicalOnly;
  let vector: Float32Array | null = null;
  try {
    vector = await deps.embedQuery(request.query);
  } catch {
    vector = null;
  }
  if (!vector || vector.length < semantic.dimensions) return lexicalOnly;
  const unit = shortenAndNormalize(vector, semantic.dimensions);

  // Tiers exactly as the lexical search ranks them, from its widest result list.
  const wide = searchIndex(
    db,
    { ...request, limit: LIMITS.maxResults },
    freshness,
    DEFAULT_RANKING,
    policy,
  );
  const tiers = wide.results
    .filter((h) => h.matchedBy.includes("ticket") || h.matchedBy.includes("path"))
    .map((h) => h.document.path);
  const tierSet = new Set(tiers);

  const query = parseQuery(request.query, policy);
  const filter = toDocumentFilter(request);
  const match = buildMatchExpression(query);
  const sectionsByPath = new Map<string, SectionCandidate[]>();
  const lexicalList: string[] = [];
  if (match)
    for (const s of searchSections(db, match, filter, SECTION_POOL)) {
      const list = sectionsByPath.get(s.path);
      if (list) list.push(s);
      else {
        sectionsByPath.set(s.path, [s]);
        if (!tierSet.has(s.path)) lexicalList.push(s.path);
      }
    }

  const ranked = semantic.rank(unit, listFilteredPaths(db, filter));
  const semanticList = ranked.ranked.filter((p) => !tierSet.has(p)).slice(0, HYBRID_POOL);
  const fused = fuseRanks(lexicalList.slice(0, HYBRID_POOL), semanticList, HYBRID_RRF_K);

  const wideByPath = new Map(wide.results.map((h) => [h.document.path, h]));
  const entries: RankedEntry[] = [
    ...tiers.map((path) => {
      const hit = wideByPath.get(path);
      return { path, score: hit?.score ?? 0, matchedBy: new Set(hit?.matchedBy ?? []) };
    }),
    // A semantic match is a section-level match: the published contract's "section" covers
    // both, so the MCP output schema is unchanged.
    ...fused.map(
      (f): RankedEntry => ({ path: f.path, score: f.score, matchedBy: new Set(["section"]) }),
    ),
  ].slice(0, request.limit);

  const docs = getDocumentsByPaths(
    db,
    entries.map((e) => e.path),
  );
  const present = entries.filter((e) => docs.has(e.path));
  const output = materializeSearchOutput(
    db,
    request,
    freshness,
    query,
    present,
    sectionsByPath,
    docs,
    ranked.bestSection,
  );
  return { output, mode: "hybrid" };
}
