/**
 * Precise retrieval: outline, selected sections, or a bounded full document.
 *
 * Selectors resolve ONLY against indexed rows — a path is looked up in the
 * `document` table, never read from disk — so nothing outside the discovery
 * allowlist is reachable, and "not found" says nothing about the filesystem.
 * A ticket with more than one document is returned as `ambiguous` with its
 * candidates; nothing is chosen silently.
 */
import { LIMITS, RESULT_TRUST_NOTE, } from "./contracts.js";
import { normalizeHeading, normalizeTicketId } from "./parseDocument.js";
import { toProvenance } from "./search.js";
import { getDocumentByPath, getDocumentsByTicket, getSectionBodies, listSections, } from "./store/queries.js";
function truncateUtf8(text, maxBytes) {
    if (Buffer.byteLength(text) <= maxBytes)
        return text;
    let cut = text.slice(0, maxBytes);
    while (Buffer.byteLength(cut) > maxBytes)
        cut = cut.slice(0, -1);
    return cut;
}
export function retrieveDocument(db, request, freshness) {
    let doc = null;
    if (request.path) {
        doc = getDocumentByPath(db, request.path);
    }
    else if (request.ticket) {
        const matches = getDocumentsByTicket(db, normalizeTicketId(request.ticket), LIMITS.maxAmbiguousCandidates + 1);
        if (matches.length > 1) {
            return {
                kind: "get",
                status: "ambiguous",
                freshness,
                candidates: matches.slice(0, LIMITS.maxAmbiguousCandidates).map(toProvenance),
                note: `${matches.length > LIMITS.maxAmbiguousCandidates ? "More than " : ""}${Math.min(matches.length, LIMITS.maxAmbiguousCandidates)} documents carry this ticket id; request one by path.`,
            };
        }
        doc = matches[0] ?? null;
    }
    if (!doc) {
        return {
            kind: "get",
            status: "not_found",
            freshness,
            note: "No indexed document matches. Only allowlisted repository documentation is indexed; try a search.",
        };
    }
    const outlineRows = listSections(db, doc.path);
    const outline = outlineRows.map((s) => ({
        sectionId: s.section_key,
        heading: s.heading,
        headingPath: s.heading_path,
        depth: s.depth,
        lines: { start: s.start_line, end: s.end_line },
        bytes: s.bytes,
    }));
    let selected = outlineRows;
    const unmatchedSelectors = [];
    if (request.mode === "sections") {
        const picked = new Set();
        for (const selector of request.sections ?? []) {
            const wanted = normalizeHeading(selector);
            const hits = outlineRows.filter((s) => s.section_key === selector || normalizeHeading(s.heading) === wanted);
            if (!hits.length)
                unmatchedSelectors.push(selector);
            for (const h of hits)
                picked.add(h.id);
        }
        selected = outlineRows.filter((s) => picked.has(s.id));
    }
    else if (request.mode === "outline") {
        selected = [];
    }
    let truncated = false;
    // The outline may use at most half the budget; a very long one is cut from the end.
    while (outline.length > 1 && Buffer.byteLength(JSON.stringify(outline)) > request.maxBytes / 2) {
        outline.pop();
        truncated = true;
    }
    let budget = request.maxBytes - Buffer.byteLength(JSON.stringify(outline)) - 2_000;
    const bodies = getSectionBodies(db, selected.map((s) => s.id));
    const sections = [];
    for (const s of selected) {
        const body = bodies.get(s.id) ?? "";
        if (budget <= 0) {
            truncated = true;
            break;
        }
        const content = truncateUtf8(body, budget);
        const cut = content.length < body.length;
        truncated ||= cut;
        budget -= Buffer.byteLength(content);
        sections.push({
            sectionId: s.section_key,
            heading: s.heading,
            headingPath: s.heading_path,
            depth: s.depth,
            lines: { start: s.start_line, end: s.end_line },
            bytes: s.bytes,
            content,
            truncated: cut,
        });
    }
    return {
        kind: "get",
        status: "ok",
        freshness,
        document: toProvenance(doc),
        mode: request.mode,
        outline,
        sections,
        unmatchedSelectors,
        truncated,
        note: RESULT_TRUST_NOTE,
    };
}
