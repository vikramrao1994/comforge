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

import {
  type DocumentProvenance,
  type Freshness,
  LIMITS,
  RESULT_TRUST_NOTE,
  type SearchHit,
  type SearchOutput,
  type SearchRequest,
} from "./contracts.ts";
import { isSafeRelativePath } from "./discovery.ts";
import { normalizeTicketId } from "./parseDocument.ts";
import { DEFAULT_POLICY, type KnowledgePolicy, ticketGrammar } from "./policy.ts";
import type { KnowledgeDatabase as Database } from "./sqlite.ts";
import {
  countDocuments,
  type DocumentFilter,
  type DocumentRow,
  findTicketDocuments,
  firstSections,
  getDocumentByPath,
  getDocumentsByPaths,
  getSectionBodies,
  getSectionsByIds,
  listDocumentsByFilter,
  type SectionCandidate,
  searchDocuments,
  searchSections,
  termPresence,
} from "./store/queries.ts";

/** Generic English function words and request verbs; nothing corpus-specific. */
const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can could did do does for from had has have how i if in into is it its " +
    "me my of on or our should so than that the their them then there these they this those to was we were what " +
    "when where which who why will with would you your all any about find show list get give tell previous " +
    "related regarding involving discuss discusses document documents report reports"
  ).split(" "),
);

const MAX_TERMS = 16;
const RRF_K = 10;
const SECTION_POOL = 400;
const DOCUMENT_POOL = 200;

export interface ParsedQuery {
  terms: string[];
  phrases: string[];
  tickets: string[];
  path: string | null;
}

export function parseQuery(raw: string, policy: KnowledgePolicy = DEFAULT_POLICY): ParsedQuery {
  const anywhere = ticketGrammar(policy).anywhere;
  let text = raw.slice(0, LIMITS.queryChars);
  const tickets = [
    ...new Set([...text.matchAll(anywhere)].map((m) => normalizeTicketId(m[1] ?? ""))),
  ].filter(Boolean);
  text = text.replace(anywhere, " ");
  let pathQuery: string | null = null;
  const trimmed = raw.trim();
  if (/\.md$/i.test(trimmed) && !/\s/.test(trimmed) && isSafeRelativePath(trimmed)) {
    pathQuery = trimmed;
    text = "";
  }
  const phrases: string[] = [];
  text = text.replace(/"([^"]{1,200})"/g, (_m, inner: string) => {
    const words = tokenize(inner);
    if (words.length > 1) phrases.push(words.join(" "));
    else if (words[0]) phrases.push(words[0]);
    return " ";
  });
  const terms = [...new Set(tokenize(text).filter((t) => !STOPWORDS.has(t)))].slice(0, MAX_TERMS);
  return { terms, phrases: phrases.slice(0, 4), tickets: tickets.slice(0, 5), path: pathQuery };
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((t) => t.length >= 2 && t.length <= 60);
}

/**
 * The only producer of FTS5 MATCH strings. Tokens contain letters, digits and
 * underscores only, and each is double-quoted, so no FTS operator or column filter
 * can be injected. Returns null when nothing is searchable.
 */
export function buildMatchExpression(query: ParsedQuery): string | null {
  const parts = [...query.phrases.map((p) => `"${p}"`), ...query.terms.map((t) => `"${t}"`)];
  return parts.length ? parts.join(" OR ") : null;
}

export function toProvenance(row: DocumentRow): DocumentProvenance {
  return {
    path: row.path,
    title: row.title,
    ticketId: row.ticket_id,
    ticketSource: row.ticket_source,
    docType: row.doc_type as DocumentProvenance["docType"],
    domain: row.domain,
    directory: row.directory,
    isArchive: row.is_archive === 1,
    verdict: {
      text: row.verdict_text,
      letter: (row.verdict_letter as DocumentProvenance["verdict"]["letter"]) ?? null,
    },
    gitState: row.git_state,
    committed: row.git_state === "committed",
    contentOid: row.content_oid,
    headOid: row.head_oid,
    lastCommit:
      row.last_commit_oid && row.last_commit_date
        ? { oid: row.last_commit_oid, date: row.last_commit_date }
        : null,
    bytes: row.bytes,
    parseStatus: row.parse_status,
    redactions: row.redaction_count,
  };
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

interface Scored {
  path: string;
  score: number;
  matchedBy: Set<SearchHit["matchedBy"][number]>;
}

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
export const DEFAULT_RANKING: RankingOptions = { documentList: false, coverage: false };

/** The document filter a search request implies; shared with the hybrid path. */
export function toDocumentFilter(request: SearchRequest): DocumentFilter {
  return {
    docTypes: request.docType,
    domains: request.domain,
    pathPrefix: request.pathPrefix,
    verdictLetters: request.verdictLetter,
    hasVerdict: request.hasVerdict,
    gitStates: request.gitState,
    includeArchive: request.includeArchive,
    ticket: request.ticket ? normalizeTicketId(request.ticket) : undefined,
  };
}

export function searchIndex(
  db: Database,
  request: SearchRequest,
  freshness: Freshness,
  ranking: RankingOptions = DEFAULT_RANKING,
  policy: KnowledgePolicy = DEFAULT_POLICY,
): SearchOutput {
  const query = parseQuery(request.query, policy);
  const filter = toDocumentFilter(request);
  const scored = new Map<string, Scored>();
  const touch = (path: string, add: number, by: SearchHit["matchedBy"][number]) => {
    const entry = scored.get(path) ?? { path, score: 0, matchedBy: new Set() };
    entry.score += add;
    entry.matchedBy.add(by);
    scored.set(path, entry);
  };

  // 1. Exact tiers.
  for (const hit of findTicketDocuments(db, query.tickets, filter))
    touch(hit.path, hit.own ? 100 : 50, "ticket");
  if (query.path) {
    const doc = getDocumentByPath(db, query.path);
    if (doc && (filter.includeArchive || doc.is_archive === 0)) touch(doc.path, 100, "path");
  }

  // 2. Fused BM25 lists.
  const match = buildMatchExpression(query);
  const sectionsByPath = new Map<string, SectionCandidate[]>();
  if (match) {
    let rank = 0;
    for (const row of ranking.documentList
      ? searchDocuments(db, match, filter, DOCUMENT_POOL)
      : []) {
      touch(row.path, 1 / (RRF_K + rank + 1), "document");
      rank += 1;
    }
    const sections = searchSections(db, match, filter, SECTION_POOL);
    let docRank = 0;
    for (const s of sections) {
      const list = sectionsByPath.get(s.path);
      if (list) list.push(s);
      else {
        sectionsByPath.set(s.path, [s]);
        touch(s.path, 1 / (RRF_K + docRank + 1), "section");
        docRank += 1;
      }
    }
  }

  // Passage-level coordination: for each document, the IDF-weighted share of query
  // units (terms and phrases) present in its best matching section together with its
  // own path words, title and verdict line. Measured at document level instead, long
  // reports contain every term somewhere and the signal vanishes. It dominates the
  // fused ranks (< 0.2), so a passage holding the query's rare terms outranks one that
  // repeats a common term; within equal coverage the fused ranks decide. Classic
  // OR-query coordination — no per-query rule or synonym list.
  const units = [...query.phrases.map((p) => `"${p}"`), ...query.terms.map((t) => `"${t}"`)];
  if (ranking.coverage && units.length > 1) {
    const total = Math.max(1, countDocuments(db, filter));
    const weighted = units
      .map((unit) => ({ presence: termPresence(db, unit, filter) }))
      .filter((u) => u.presence.paths.size > 0)
      .map((u) => ({ ...u, idf: Math.log(1 + total / u.presence.paths.size) }));
    const idfSum = weighted.reduce((sum, u) => sum + u.idf, 0);
    if (idfSum > 0) {
      for (const entry of scored.values()) {
        const fieldCoverage = (sectionId: number | null) =>
          weighted.reduce(
            (sum, u) =>
              u.presence.documentFields.has(entry.path) ||
              (sectionId !== null && u.presence.sections.has(sectionId))
                ? sum + u.idf
                : sum,
            0,
          );
        const candidates = sectionsByPath.get(entry.path) ?? [];
        let best = fieldCoverage(null);
        for (const s of candidates) best = Math.max(best, fieldCoverage(s.id));
        entry.score += best / idfSum;
      }
    }
  }

  // Filters (or a ticket filter) without any text: newest matching documents.
  if (!match && !query.tickets.length && !query.path) {
    let rank = 0;
    for (const row of listDocumentsByFilter(db, filter, request.limit)) {
      touch(row.path, 1 / (RRF_K + rank + 1), "filter");
      rank += 1;
    }
  }

  const docs = getDocumentsByPaths(db, [...scored.keys()]);
  const ordered = [...scored.values()]
    .filter((s) => docs.has(s.path))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const da = docs.get(a.path)?.last_commit_date ?? "9999";
      const dbb = docs.get(b.path)?.last_commit_date ?? "9999";
      if (da !== dbb) return da < dbb ? 1 : -1;
      return a.path < b.path ? -1 : 1;
    })
    .slice(0, request.limit);

  return materializeSearchOutput(db, request, freshness, query, ordered, sectionsByPath, docs);
}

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
export function materializeSearchOutput(
  db: Database,
  request: SearchRequest,
  freshness: Freshness,
  query: ParsedQuery,
  ordered: readonly RankedEntry[],
  sectionsByPath: ReadonlyMap<string, SectionCandidate[]>,
  docs: Map<string, DocumentRow> = getDocumentsByPaths(
    db,
    ordered.map((e) => e.path),
  ),
  semanticSections: ReadonlyMap<string, number> = new Map(),
): SearchOutput {
  const semanticRows = getSectionsByIds(db, [
    ...new Set(
      ordered
        .filter((e) => !sectionsByPath.get(e.path)?.length && semanticSections.has(e.path))
        .map((e) => semanticSections.get(e.path) as number),
    ),
  ]);
  const semanticBodies = getSectionBodies(db, [...semanticRows.keys()]);
  const results: SearchHit[] = ordered.map((entry, index) => {
    const row = docs.get(entry.path) as DocumentRow;
    const matched = (sectionsByPath.get(entry.path) ?? []).slice(0, request.sectionsPerDocument);
    const semanticId = semanticSections.get(entry.path);
    const semanticRow = semanticId === undefined ? undefined : semanticRows.get(semanticId);
    let sections: SearchHit["sections"];
    if (!matched.length && semanticRow) {
      sections = [
        {
          sectionId: semanticRow.section_key,
          heading: semanticRow.heading,
          headingPath: semanticRow.heading_path,
          depth: semanticRow.depth,
          lines: { start: semanticRow.start_line, end: semanticRow.end_line },
          snippet: clip(semanticBodies.get(semanticRow.id) ?? "", LIMITS.snippetChars),
        },
      ];
    } else if (matched.length) {
      sections = matched.map((s) => ({
        sectionId: s.sectionKey,
        heading: s.heading,
        headingPath: s.headingPath,
        depth: s.depth,
        lines: { start: s.startLine, end: s.endLine },
        snippet: clip(s.snippet, LIMITS.snippetChars),
      }));
    } else {
      const fallback = firstSections(db, entry.path, true, request.sectionsPerDocument);
      const bodies = getSectionBodies(
        db,
        fallback.map((s) => s.id),
      );
      sections = fallback.map((s) => ({
        sectionId: s.section_key,
        heading: s.heading,
        headingPath: s.heading_path,
        depth: s.depth,
        lines: { start: s.start_line, end: s.end_line },
        snippet: clip(bodies.get(s.id) ?? "", LIMITS.snippetChars),
      }));
    }
    return {
      rank: index + 1,
      score: Math.round(entry.score * 10_000) / 10_000,
      matchedBy: [...entry.matchedBy].sort(),
      document: toProvenance(row),
      sections,
    };
  });

  const output: SearchOutput = {
    kind: "search",
    freshness,
    query: { terms: query.terms, tickets: query.tickets, phrases: query.phrases },
    results,
    truncated: false,
    note: RESULT_TRUST_NOTE,
  };
  while (
    output.results.length > 0 &&
    Buffer.byteLength(JSON.stringify(output)) > LIMITS.searchResponseBytes
  ) {
    output.results.pop();
    output.truncated = true;
  }
  return output;
}
