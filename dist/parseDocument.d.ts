/**
 * Deterministic structural parser for repository Markdown.
 *
 * Line-based on purpose: it only needs ATX headings, code fences and frontmatter, and a
 * full Markdown AST pipeline measured several times slower than the full-rebuild budget.
 * Fences follow CommonMark (``` or ~~~, ≤3 spaces indent, closing fence of the same
 * character and at least the opening length), so a `# heading` inside a code block or
 * a Mermaid block is never a section boundary. Setext headings and HTML-block headings
 * are not recognised (documented limitation; the corpus uses ATX).
 *
 * Sections PARTITION the document: every line belongs to exactly one section, a
 * section holds only its directly associated lines (not its descendants), and the
 * concatenation of section bodies reproduces the (redacted) document. Headings at
 * depth 5–6 are body text.
 */
import type { DocType } from "./contracts.ts";
import { type KnowledgePolicy } from "./policy.ts";
/** Bump when parsing OR section-key derivation changes: every document is then reparsed. */
export declare const PARSER_VERSION = 3;
export declare const MAX_SECTION_DEPTH = 4;
export interface ParsedSection {
    ordinal: number;
    heading: string;
    headingPath: string;
    /** 0 = introduction (lines before the first heading), else 1–4. */
    depth: number;
    /** 1-based inclusive line range. */
    startLine: number;
    endLine: number;
    body: string;
}
export interface DocumentMetadata {
    title: string;
    ticketId: string | null;
    ticketSource: "h1" | "filename" | "h1_filename_conflict" | "none";
    docType: DocType;
    domain: string;
    directory: string;
    verdictText: string | null;
    verdictLetter: string | null;
}
export interface ParsedDocument {
    metadata: DocumentMetadata;
    sections: ParsedSection[];
    lineCount: number;
    parseStatus: "ok" | "fallback";
}
export declare function normalizeTicketId(raw: string): string;
/** Lowercase, numbering removed ("7.", "11.2", "§3"), whitespace collapsed. */
export declare function normalizeHeading(text: string): string;
export declare function splitSections(text: string): {
    sections: ParsedSection[];
    lineCount: number;
    frontmatterTitle: string | null;
};
export declare function extractVerdict(sections: ParsedSection[]): {
    text: string | null;
    letter: string | null;
};
export declare function deriveMetadata(p: string, sections: ParsedSection[], frontmatterTitle: string | null, policy: KnowledgePolicy): DocumentMetadata;
/**
 * Parse one (already redacted) document. Never throws: on an unexpected error the
 * whole document becomes one searchable section with `parseStatus: "fallback"`.
 */
export declare function parseDocument(p: string, redactedText: string, policy: KnowledgePolicy, 
/** Test seam: lets the fallback path be exercised deterministically. */
splitter?: typeof splitSections): ParsedDocument;
