/**
 * Preliminary metadata inspection of an archive, never extraction. The exchange transfers an
 * archive's bytes unchanged. This reads only the archive's own directory (a ZIP's central
 * directory and local headers, a TAR's headers, a gzip trailer) and reports what it declares:
 * traversal, absolute paths, links, special entries, header disagreement and declared sizes.
 *
 * It is NOT an extraction safety guarantee. Declared sizes and names can lie; compressed data is
 * never inflated, so a gzip's contents (including a .tar.gz's members) are not seen at all. An
 * extractor must still enforce its own limits: a destination jail, no links, a byte budget while
 * inflating, and an entry count. `noFindings` means only that this inspection found nothing.
 */
export interface ArchiveEntry {
    name: string;
    /** Declared uncompressed size; for a link or directory, 0. */
    size: number;
    compressedSize: number | null;
    type: "file" | "directory" | "symlink" | "hardlink" | "other";
}
export type ArchiveFinding = "path-traversal" | "absolute-path" | "link-entry" | "bomb-ratio" | "too-many-entries" | "truncated" | "encrypted"
/** A PAX or GNU long-name header, a device, FIFO or other special entry: the listing may not
 * be what an extractor creates. */
 | "unsupported-entry"
/** A ZIP entry whose local header names another path than the central directory. */
 | "header-mismatch";
export interface ArchiveReport {
    format: "zip" | "tar" | "gzip";
    entries: ArchiveEntry[];
    /** Entries beyond `maxEntries` are counted, not listed. */
    totalEntries: number;
    declaredUncompressedBytes: number;
    findings: {
        finding: ArchiveFinding;
        entry: string | null;
    }[];
    /** This inspection found nothing. Not a statement that extracting is safe. */
    noFindings: boolean;
    /**
     * `metadata`: every entry's declared metadata was read (ZIP, TAR); `trailer-only`: only a gzip
     * trailer (the compressed contents were not inspected).
     */
    coverage: "metadata" | "trailer-only";
    /** Always false: inspection never establishes that extraction is safe. */
    extractionSafe: false;
    /** What this report cannot tell, in words. */
    limitations: string[];
}
export interface ArchiveLimits {
    maxEntries: number;
    /** Declared uncompressed / compressed above this is a bomb finding. */
    maxRatio: number;
    maxUncompressedBytes: number;
}
export declare const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits;
/**
 * Inspect an archive's directory. For gzip only the trailer's declared size is read (the
 * compressed stream is never inflated), so a `.tar.gz` reports the gzip ratio, not its members.
 */
export declare function inspectArchive(bytes: Uint8Array, limits?: ArchiveLimits): ArchiveReport | null;
