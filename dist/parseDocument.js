import { ticketGrammar } from "./policy.js";
/** Bump when parsing OR section-key derivation changes: every document is then reparsed. */
export const PARSER_VERSION = 3;
export const MAX_SECTION_DEPTH = 4;
const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
export function normalizeTicketId(raw) {
    return raw.toUpperCase();
}
function stripInlineMarkup(text) {
    return text
        .replace(/[ \t]+#+[ \t]*$/, "")
        .replace(/`([^`]*)`/g, "$1")
        .replace(/\*\*([^*]*)\*\*/g, "$1")
        .replace(/__([^_]*)__/g, "$1")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .trim();
}
/** Lowercase, numbering removed ("7.", "11.2", "§3"), whitespace collapsed. */
export function normalizeHeading(text) {
    return text
        .toLowerCase()
        .replace(/^(?:§\s*)?(?:\d+[a-z]?(?:\.\d+)*\.?|[a-z]\.|\([a-z0-9]+\))\s+/, "")
        .replace(/\s+/g, " ")
        .trim();
}
function frontmatterEnd(lines) {
    if (lines[0]?.trim() !== "---")
        return -1;
    for (let i = 1; i < Math.min(lines.length, 200); i += 1) {
        const t = lines[i]?.trim();
        if (t === "---" || t === "...")
            return i;
    }
    return -1;
}
export function splitSections(text) {
    const lines = text.split("\n");
    const fmEnd = frontmatterEnd(lines);
    let frontmatterTitle = null;
    if (fmEnd > 0) {
        for (let i = 1; i < fmEnd; i += 1) {
            const m = /^title:\s*["']?(.+?)["']?\s*$/.exec(lines[i] ?? "");
            if (m?.[1]) {
                frontmatterTitle = m[1];
                break;
            }
        }
    }
    const boundaries = [];
    let fence = null;
    for (let i = fmEnd + 1; i < lines.length; i += 1) {
        const raw = (lines[i] ?? "").replace(/\r$/, "");
        if (fence) {
            const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(raw);
            if (close?.[1] && close[1][0] === fence.char && close[1].length >= fence.length)
                fence = null;
            continue;
        }
        const open = FENCE_OPEN.exec(raw);
        if (open?.[2] && !(open[2][0] === "`" && (open[3] ?? "").includes("`"))) {
            fence = { char: open[2][0] ?? "`", length: open[2].length };
            continue;
        }
        const heading = ATX_HEADING.exec(raw);
        if (heading?.[1] && heading[1].length <= MAX_SECTION_DEPTH) {
            boundaries.push({
                line: i,
                depth: heading[1].length,
                heading: stripInlineMarkup(heading[2] ?? "") || "(untitled)",
            });
        }
    }
    const sections = [];
    const firstHeadingLine = boundaries[0]?.line ?? lines.length;
    if (firstHeadingLine > 0) {
        sections.push({
            ordinal: 0,
            heading: "(introduction)",
            headingPath: "(introduction)",
            depth: 0,
            startLine: 1,
            endLine: firstHeadingLine,
            body: lines.slice(0, firstHeadingLine).join("\n"),
        });
    }
    const stack = [];
    boundaries.forEach((b, index) => {
        const end = (boundaries[index + 1]?.line ?? lines.length) - 1;
        stack.length = b.depth - 1;
        for (let d = 0; d < b.depth - 1; d += 1)
            stack[d] ??= "…";
        stack[b.depth - 1] = b.heading;
        sections.push({
            ordinal: sections.length,
            heading: b.heading,
            headingPath: stack.slice(0, b.depth).join(" › "),
            depth: b.depth,
            startLine: b.line + 1,
            endLine: end + 1,
            body: lines.slice(b.line, end + 1).join("\n"),
        });
    });
    return { sections, lineCount: lines.length, frontmatterTitle };
}
const VERDICT_LETTER = /^(?:[*_>\s]*)(?:(?:final\s+|executive\s+)?(?:verdict|decision)\s*(?:[:—–-]|\*\*)?\s*)?(?:[*_]*\s*)([A-H])(?=\s*(?:[—–:,]|-\s|\*\*\s*[—–-]|\s[—–-]))/i;
function firstContentLine(body) {
    for (const line of body.split("\n").slice(1)) {
        const t = line.trim();
        if (!t || /^\|?\s*:?-{3,}/.test(t) || /^```|^~~~/.test(t))
            continue;
        return t;
    }
    return null;
}
/** "Verdict" anywhere in an H2/H3 ("Executive summary and verdict"); "Decision" only when it leads. */
function isVerdictHeading(heading) {
    const h = normalizeHeading(heading);
    return /\bverdict\b/.test(h) || /^(?:(?:final|executive)\s+)?decision\b/.test(h);
}
export function extractVerdict(sections) {
    let text = null;
    // H1 is the document title — "Delegation Decision and …" is not a verdict.
    const verdictSection = sections.find((s) => (s.depth === 2 || s.depth === 3) && isVerdictHeading(s.heading));
    if (verdictSection) {
        // The heading itself carries the verdict only in the "Verdict — A, …" / "Decision: …" form.
        const carried = /^(?:(?:final|executive)\s+)?(?:verdict|decision)\s*[:—–-]\s*(.{2,})$/i.exec(normalizeHeading(verdictSection.heading));
        text = carried
            ? verdictSection.heading.replace(/^(?:§\s*)?(?:\d+[a-z]?(?:\.\d+)*\.?|[A-Za-z]\.)\s+/, "")
            : firstContentLine(verdictSection.body);
    }
    else {
        for (const s of sections.slice(0, 4)) {
            const m = /^\s*(?:[*_]{2})?\s*(?:final\s+)?verdict\s*:?\s*(?:[*_]{2})?\s*[:—–-]?\s*(.{2,})$/im.exec(s.body);
            if (m) {
                text = m[0].trim();
                break;
            }
        }
    }
    if (!text)
        return { text: null, letter: null };
    const clean = text.replace(/\s+/g, " ").slice(0, 280);
    const letterMatch = VERDICT_LETTER.exec(clean);
    return { text: clean, letter: letterMatch?.[1] ? letterMatch[1].toUpperCase() : null };
}
function deriveDocType(p, hasTicket, policy) {
    const lower = p.toLowerCase();
    const stem = (lower.split("/").pop() ?? "").replace(/\.md$/, "");
    for (const rule of policy.docTypeRules) {
        if (rule.prefix !== undefined && !lower.startsWith(rule.prefix))
            continue;
        if (rule.paths !== undefined && !rule.paths.includes(lower))
            continue;
        if (rule.stem !== undefined && !new RegExp(rule.stem).test(stem))
            continue;
        return rule.type;
    }
    return hasTicket ? "report" : "document";
}
function deriveDirectory(p, policy) {
    const parts = p.split("/");
    parts.pop();
    const filtered = parts.filter((s) => s !== policy.archiveSegment);
    return filtered.slice(0, 2).join("/") || ".";
}
function deriveDomain(p, ticketId, policy) {
    if (ticketId)
        return (ticketId.split("-")[0] ?? "").toLowerCase();
    const parts = p.split("/");
    const top = parts[0] ?? "";
    if (policy.domain.nestedRoots.includes(top) && parts.length > 2)
        return parts[1] ?? top;
    if (parts.length === 1)
        return policy.domain.root;
    return policy.domain.byTop[top] ?? top;
}
export function deriveMetadata(p, sections, frontmatterTitle, policy) {
    const grammar = ticketGrammar(policy);
    const h1 = sections.find((s) => s.depth === 1);
    const fileName = (p.split("/").pop() ?? p).replace(/\.md$/i, "");
    const fromHeading = h1 ? grammar.inHeading.exec(h1.heading)?.[1] : undefined;
    const fromFilename = grammar.inFilename.exec(fileName)?.[1];
    let ticketId = null;
    let ticketSource = "none";
    if (fromHeading) {
        ticketId = normalizeTicketId(fromHeading);
        ticketSource =
            fromFilename && normalizeTicketId(fromFilename) !== ticketId ? "h1_filename_conflict" : "h1";
    }
    else if (fromFilename) {
        ticketId = normalizeTicketId(fromFilename);
        ticketSource = "filename";
    }
    const verdict = extractVerdict(sections);
    return {
        title: (h1?.heading ?? frontmatterTitle ?? fileName).slice(0, 300),
        ticketId,
        ticketSource,
        docType: deriveDocType(p, ticketId !== null, policy),
        domain: deriveDomain(p, ticketId, policy),
        directory: deriveDirectory(p, policy),
        verdictText: verdict.text,
        verdictLetter: verdict.letter,
    };
}
/**
 * Parse one (already redacted) document. Never throws: on an unexpected error the
 * whole document becomes one searchable section with `parseStatus: "fallback"`.
 */
export function parseDocument(p, redactedText, policy, 
/** Test seam: lets the fallback path be exercised deterministically. */
splitter = splitSections) {
    try {
        const { sections, lineCount, frontmatterTitle } = splitter(redactedText);
        return {
            metadata: deriveMetadata(p, sections, frontmatterTitle, policy),
            sections,
            lineCount,
            parseStatus: "ok",
        };
    }
    catch {
        const lineCount = redactedText.split("\n").length;
        const fileName = (p.split("/").pop() ?? p).replace(/\.md$/i, "");
        return {
            metadata: {
                title: fileName,
                ticketId: null,
                ticketSource: "none",
                docType: "document",
                domain: deriveDomain(p, null, policy),
                directory: deriveDirectory(p, policy),
                verdictText: null,
                verdictLetter: null,
            },
            sections: [
                {
                    ordinal: 0,
                    heading: "(document)",
                    headingPath: "(document)",
                    depth: 0,
                    startLine: 1,
                    endLine: lineCount,
                    body: redactedText,
                },
            ],
            lineCount,
            parseStatus: "fallback",
        };
    }
}
