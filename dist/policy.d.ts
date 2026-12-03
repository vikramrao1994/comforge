/**
 * Format-agnostic transfer policy: a file is moved as opaque bytes whatever its format, and only
 * classified so that a reader knows how it may be presented. Nothing here parses a document,
 * renders active content or extracts an archive.
 */
export type ContentClass = "image" | "video" | "audio" | "document" | "text" | "data" | "archive" | "active" | "binary";
export interface TransferPolicy {
    /** Largest file accepted, in bytes. */
    maxBytes: number;
    /** Most files in one attach. */
    maxFiles: number;
    /** Total bytes in one attach. */
    maxTotalBytes: number;
    /**
     * Extensions refused outright (lower case, without the dot). Executables are refused by default:
     * the exchange never runs anything, but a reader's tooling might.
     */
    deniedExtensions: readonly string[];
    /** When set, only these extensions are accepted (lower case, without the dot). */
    allowedExtensions: readonly string[] | null;
}
export declare const DEFAULT_POLICY: TransferPolicy;
export declare function extensionOf(filename: string): string;
export interface Classification {
    mime: string;
    cls: ContentClass;
    /** Whether the bytes are valid UTF-8 without NUL. */
    utf8: boolean;
    /** The extension and the bytes disagree (for example a PNG named `.pdf`). */
    mismatch: boolean;
}
/**
 * Classify bytes for presentation. An executable signature is `binary` whatever the name; a
 * name/content disagreement is reported, and the content wins.
 */
export declare function classify(filename: string, bytes: Uint8Array): Classification;
export type NameVerdict = {
    ok: true;
    name: string;
} | {
    ok: false;
    reason: string;
};
/**
 * A published filename: a single path segment, no control or bidi characters, no reserved device
 * names, no leading dot, at most 255 UTF-8 bytes. Unsafe names are refused, never silently
 * rewritten, so the name a reader sees is the name the publisher chose.
 */
export declare function checkFilename(raw: string): NameVerdict;
export type PolicyVerdict = {
    ok: true;
} | {
    ok: false;
    code: "too-large" | "denied-type" | "unsafe-name";
    reason: string;
};
export declare function checkFile(policy: TransferPolicy, filename: string, size: number): PolicyVerdict;
/**
 * Whether a reader may be shown the bytes as model-visible content: raster images as native
 * image content, UTF-8 text and data as text. Active content (HTML, SVG, scripts) is text to read,
 * never something to render or run.
 */
export declare function presentation(c: Classification): "image" | "text" | "download";
