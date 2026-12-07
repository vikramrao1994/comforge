/**
 * Read-side SQL for the engineering index. Every value is a bound parameter; the
 * only string that reaches `MATCH` is built by `buildMatchExpression()` in
 * `search.ts` from sanitised, double-quoted word tokens — never raw user input.
 */
import { z } from "zod";
const DocumentRowSchema = z.object({
    path: z.string(),
    content_oid: z.string(),
    head_oid: z.string().nullable(),
    git_state: z.enum(["committed", "modified", "added", "untracked"]),
    title: z.string(),
    ticket_id: z.string().nullable(),
    ticket_source: z.enum(["h1", "filename", "h1_filename_conflict", "none"]),
    doc_type: z.string(),
    domain: z.string(),
    directory: z.string(),
    is_archive: z.number(),
    verdict_text: z.string().nullable(),
    verdict_letter: z.string().nullable(),
    bytes: z.number(),
    line_count: z.number(),
    section_count: z.number(),
    redaction_count: z.number(),
    parse_status: z.enum(["ok", "fallback"]),
    last_commit_oid: z.string().nullable(),
    last_commit_date: z.string().nullable(),
});
const SectionRowSchema = z.object({
    id: z.number(),
    path: z.string(),
    ordinal: z.number(),
    section_key: z.string(),
    heading: z.string(),
    heading_path: z.string(),
    depth: z.number(),
    start_line: z.number(),
    end_line: z.number(),
    bytes: z.number(),
});
const DOCUMENT_COLUMNS = `path, content_oid, head_oid, git_state, title, ticket_id, ticket_source, doc_type, domain,
  directory, is_archive, verdict_text, verdict_letter, bytes, line_count, section_count, redaction_count, parse_status,
  last_commit_oid, last_commit_date`;
function parseRows(schema, rows) {
    const out = [];
    for (const row of rows) {
        const parsed = schema.safeParse(row);
        if (parsed.success)
            out.push(parsed.data);
        else
            console.error("[comforge-knowledge] skipped malformed index row");
    }
    return out;
}
/** SQL fragment over alias `d` plus its parameters. */
export function filterClause(filter) {
    const parts = [];
    const params = [];
    const inList = (column, values) => {
        parts.push(`${column} IN (${values.map(() => "?").join(",")})`);
        params.push(...values);
    };
    if (!filter.includeArchive)
        parts.push("d.is_archive = 0");
    if (filter.docTypes?.length)
        inList("d.doc_type", filter.docTypes);
    if (filter.domains?.length) {
        const marks = filter.domains.map(() => "?").join(",");
        parts.push(`(d.domain IN (${marks}) OR substr(d.directory, instr(d.directory, '/') + 1) IN (${marks}))`);
        params.push(...filter.domains, ...filter.domains);
    }
    if (filter.pathPrefix) {
        parts.push("substr(d.path, 1, ?) = ?");
        params.push(filter.pathPrefix.length, filter.pathPrefix);
    }
    if (filter.verdictLetters?.length)
        inList("d.verdict_letter", filter.verdictLetters);
    if (filter.hasVerdict === true)
        parts.push("d.verdict_text IS NOT NULL");
    if (filter.hasVerdict === false)
        parts.push("d.verdict_text IS NULL");
    if (filter.gitStates?.length)
        inList("d.git_state", filter.gitStates);
    if (filter.ticket) {
        parts.push("d.ticket_id = ?");
        params.push(filter.ticket);
    }
    return { sql: parts.length ? parts.join(" AND ") : "1", params };
}
export function getDocumentByPath(db, path) {
    return (parseRows(DocumentRowSchema, [db.query(`SELECT ${DOCUMENT_COLUMNS} FROM document WHERE path = ?`).get(path)].filter(Boolean))[0] ?? null);
}
export function getDocumentsByTicket(db, ticket, limit) {
    return parseRows(DocumentRowSchema, db
        .query(`SELECT ${DOCUMENT_COLUMNS} FROM document WHERE ticket_id = ? ORDER BY is_archive, path LIMIT ?`)
        .all(ticket, limit));
}
/**
 * The most values one IN list binds. Some SQLite builds lower SQLITE_MAX_VARIABLE_NUMBER (Cloudflare
 * Durable Objects allow 100 per statement), so every list of ids or paths is read in chunks of at
 * most this many; a chunked read returns the same rows as one read.
 */
export const MAX_IN_LIST = 100;
function chunks(values) {
    const out = [];
    for (let i = 0; i < values.length; i += MAX_IN_LIST)
        out.push(values.slice(i, i + MAX_IN_LIST));
    return out;
}
export function getDocumentsByPaths(db, paths) {
    const out = new Map();
    for (const slice of chunks(paths)) {
        const rows = db
            .query(`SELECT ${DOCUMENT_COLUMNS} FROM document WHERE path IN (${slice.map(() => "?").join(",")})`)
            .all(...slice);
        for (const row of parseRows(DocumentRowSchema, rows))
            out.set(row.path, row);
    }
    return out;
}
/** Documents matching filters only (no text query), newest first. */
export function listDocumentsByFilter(db, filter, limit) {
    const where = filterClause(filter);
    return parseRows(DocumentRowSchema, db
        .query(`SELECT ${DOCUMENT_COLUMNS.replace(/(^|,\s*)(\w)/g, "$1d.$2")} FROM document d WHERE ${where.sql}
         ORDER BY coalesce(d.last_commit_date, '9999') DESC, d.path LIMIT ?`)
        .all(...where.params, limit));
}
/** Paths whose own ticket id or filename stem is one of `tickets` (exact tier). */
export function findTicketDocuments(db, tickets, filter) {
    if (!tickets.length)
        return [];
    const where = filterClause({ ...filter, ticket: undefined });
    const marks = tickets.map(() => "?").join(",");
    const rows = db
        .query(`SELECT d.path AS path, (d.ticket_id IN (${marks})) AS own FROM document d
       WHERE ${where.sql} AND (d.ticket_id IN (${marks}) OR ${tickets.map(() => "instr(upper(d.path), ?) > 0").join(" OR ")})
       ORDER BY own DESC, d.is_archive, d.path LIMIT 50`)
        .all(...tickets, ...where.params, ...tickets, ...tickets);
    return rows.map((r) => ({ path: r.path, own: r.own === 1 }));
}
export function searchSections(db, match, filter, limit) {
    const where = filterClause(filter);
    const rows = db
        .query(`SELECT s.id AS id, s.path AS path, s.section_key AS sectionKey, s.heading AS heading,
              s.heading_path AS headingPath, s.depth AS depth, s.start_line AS startLine, s.end_line AS endLine,
              bm25(section_fts, 3.0, 1.0) AS score,
              snippet(section_fts, 1, '«', '»', '…', 28) AS snippet
       FROM section_fts JOIN section s ON s.id = section_fts.rowid JOIN document d ON d.path = s.path
       WHERE section_fts MATCH ? AND ${where.sql}
       ORDER BY score LIMIT ?`)
        .all(match, ...where.params, limit);
    return rows;
}
export function searchDocuments(db, match, filter, limit) {
    const where = filterClause(filter);
    return db
        .query(`SELECT d.path AS path, bm25(document_fts, 2.0, 4.0, 2.0) AS score
       FROM document_fts JOIN document d ON d.rowid = document_fts.rowid
       WHERE document_fts MATCH ? AND ${where.sql}
       ORDER BY score LIMIT ?`)
        .all(match, ...where.params, limit);
}
export function termPresence(db, match, filter) {
    const where = filterClause(filter);
    const presence = {
        paths: new Set(),
        sections: new Set(),
        documentFields: new Set(),
    };
    for (const row of db
        .query(`SELECT s.id AS id, s.path AS path FROM section_fts JOIN section s ON s.id = section_fts.rowid
       JOIN document d ON d.path = s.path WHERE section_fts MATCH ? AND ${where.sql}`)
        .all(match, ...where.params)) {
        presence.sections.add(row.id);
        presence.paths.add(row.path);
    }
    for (const row of db
        .query(`SELECT d.path AS path FROM document_fts JOIN document d ON d.rowid = document_fts.rowid
       WHERE document_fts MATCH ? AND ${where.sql}`)
        .all(match, ...where.params)) {
        presence.documentFields.add(row.path);
        presence.paths.add(row.path);
    }
    return presence;
}
export function countDocuments(db, filter) {
    const where = filterClause(filter);
    return db.query(`SELECT COUNT(*) AS n FROM document d WHERE ${where.sql}`).get(...where.params).n;
}
export function listSections(db, path) {
    return parseRows(SectionRowSchema, db
        .query(`SELECT id, path, ordinal, section_key, heading, heading_path, depth, start_line, end_line, length(CAST(body AS BLOB)) AS bytes
         FROM section WHERE path = ? ORDER BY ordinal`)
        .all(path));
}
export function getSectionBodies(db, ids) {
    const out = new Map();
    if (!ids.length)
        return out;
    for (const slice of chunks(ids)) {
        const rows = db
            .query(`SELECT id, body FROM section WHERE id IN (${slice.map(() => "?").join(",")})`)
            .all(...slice);
        for (const row of rows)
            out.set(row.id, row.body);
    }
    return out;
}
export function firstSections(db, path, preferVerdict, count) {
    const all = listSections(db, path);
    if (!preferVerdict)
        return all.slice(0, count);
    const verdict = all.filter((s) => s.depth >= 1 && s.depth <= 3 && /\b(verdict|decision)\b/i.test(s.heading));
    const rest = all.filter((s) => !verdict.includes(s));
    return [...verdict, ...rest].slice(0, count);
}
export function readIndexCounts(db) {
    const one = (sql) => db.query(sql).get().n;
    const byGitState = {};
    for (const row of db
        .query("SELECT git_state AS s, COUNT(*) AS n FROM document GROUP BY git_state")
        .all()) {
        byGitState[row.s] = row.n;
    }
    return {
        documents: one("SELECT COUNT(*) AS n FROM document"),
        sections: one("SELECT COUNT(*) AS n FROM section"),
        archivedDocuments: one("SELECT COUNT(*) AS n FROM document WHERE is_archive = 1"),
        documentsWithTicket: one("SELECT COUNT(*) AS n FROM document WHERE ticket_id IS NOT NULL"),
        documentsWithVerdictText: one("SELECT COUNT(*) AS n FROM document WHERE verdict_text IS NOT NULL"),
        documentsWithVerdictLetter: one("SELECT COUNT(*) AS n FROM document WHERE verdict_letter IS NOT NULL"),
        parseFallbacks: one("SELECT COUNT(*) AS n FROM document WHERE parse_status = 'fallback'"),
        documentsWithRedactions: one("SELECT COUNT(*) AS n FROM document WHERE redaction_count > 0"),
        byGitState,
    };
}
export function readLastRun(db) {
    return (db.query("SELECT * FROM index_run ORDER BY id DESC LIMIT 1").get() ?? null);
}
// ── Semantic retrieval ───────────────────────────────────────────────────────
const EmbeddableSectionSchema = z.object({
    id: z.number(),
    path: z.string(),
    title: z.string(),
    heading_path: z.string(),
    body: z.string(),
});
/**
 * Every section eligible for an embedding: non-archive documents only. Rows come from the
 * index, so they have already passed the discovery allowlist and `redactSecrets()` (and, in
 * a remote bundle, the remote corpus policy and personal-data redaction) — this is the only
 * text that may reach an embedding provider.
 */
export function listEmbeddableSections(db) {
    return parseRows(EmbeddableSectionSchema, db
        .query(`SELECT s.id, s.path, d.title, s.heading_path, s.body
         FROM section s JOIN document d ON d.path = s.path
         WHERE d.is_archive = 0 ORDER BY s.id`)
        .all());
}
/** Paths of the documents a search filter admits (the semantic list honours the same filter). */
export function listFilteredPaths(db, filter) {
    const where = filterClause(filter);
    const rows = db
        .query(`SELECT d.path AS path FROM document d WHERE ${where.sql}`)
        .all(...where.params);
    return new Set(parseRows(z.object({ path: z.string() }), rows).map((r) => r.path));
}
export function getSectionsByIds(db, ids) {
    const out = new Map();
    if (!ids.length)
        return out;
    for (const slice of chunks(ids)) {
        const rows = db
            .query(`SELECT id, path, ordinal, section_key, heading, heading_path, depth, start_line, end_line,
                length(CAST(body AS BLOB)) AS bytes
         FROM section WHERE id IN (${slice.map(() => "?").join(",")})`)
            .all(...slice);
        for (const row of parseRows(SectionRowSchema, rows))
            out.set(row.id, row);
    }
    return out;
}
/** A cheap identity of the index contents: changes whenever a refresh adds, edits or removes. */
export function readIndexStamp(db) {
    const row = db
        .query(`SELECT (SELECT coalesce(max(id), 0) FROM index_run WHERE status = 'completed') AS run,
              (SELECT count(*) FROM section) AS sections,
              (SELECT coalesce(max(id), 0) FROM section) AS maxId`)
        .get();
    const parsed = z
        .object({ run: z.number(), sections: z.number(), maxId: z.number() })
        .safeParse(row);
    return parsed.success
        ? `${parsed.data.run}:${parsed.data.sections}:${parsed.data.maxId}`
        : "unknown";
}
