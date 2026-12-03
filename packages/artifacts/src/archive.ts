/**
 * Archive inspection without extraction. The exchange never unpacks an archive: it transfers the
 * archive's bytes unchanged. A reader that wants to know what is inside gets a bounded listing
 * with findings (path traversal, absolute paths, links, decompression-bomb ratios) so its own
 * tooling can refuse before extracting. Nothing here inflates data.
 */

export interface ArchiveEntry {
  name: string;
  /** Declared uncompressed size; for a link or directory, 0. */
  size: number;
  compressedSize: number | null;
  type: "file" | "directory" | "symlink" | "hardlink" | "other";
}

export type ArchiveFinding =
  | "path-traversal"
  | "absolute-path"
  | "link-entry"
  | "bomb-ratio"
  | "too-many-entries"
  | "truncated"
  | "encrypted"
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
  findings: { finding: ArchiveFinding; entry: string | null }[];
  /** Whether a careful extractor could proceed: no finding at all. */
  safe: boolean;
}

export interface ArchiveLimits {
  maxEntries: number;
  /** Declared uncompressed / compressed above this is a bomb finding. */
  maxRatio: number;
  maxUncompressedBytes: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntries: 10_000,
  maxRatio: 100,
  maxUncompressedBytes: 1024 * 1024 * 1024,
};

function unsafePath(name: string): ArchiveFinding | null {
  const n = name.replace(/\\/g, "/");
  if (n.startsWith("/") || /^[A-Za-z]:/.test(n)) return "absolute-path";
  if (n.split("/").some((s) => s === "..")) return "path-traversal";
  return null;
}

function finish(
  format: ArchiveReport["format"],
  entries: ArchiveEntry[],
  total: number,
  compressed: number,
  findings: ArchiveReport["findings"],
  limits: ArchiveLimits,
): ArchiveReport {
  const declared = entries.reduce((s, e) => s + e.size, 0);
  for (const e of entries) {
    const p = unsafePath(e.name);
    if (p) findings.push({ finding: p, entry: e.name });
    if (e.type === "symlink" || e.type === "hardlink")
      findings.push({ finding: "link-entry", entry: e.name });
  }
  if (total > limits.maxEntries) findings.push({ finding: "too-many-entries", entry: null });
  if (
    declared > limits.maxUncompressedBytes ||
    (compressed > 0 && declared / compressed > limits.maxRatio)
  )
    findings.push({ finding: "bomb-ratio", entry: null });
  return {
    format,
    entries,
    totalEntries: total,
    declaredUncompressedBytes: declared,
    findings,
    safe: findings.length === 0,
  };
}

function zip(bytes: Uint8Array, limits: ArchiveLimits): ArchiveReport {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const findings: ArchiveReport["findings"] = [];
  // End of central directory: last 22..65557 bytes.
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0)
    return finish("zip", [], 0, bytes.byteLength, [{ finding: "truncated", entry: null }], limits);
  const total = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const entries: ArchiveEntry[] = [];
  const dec = new TextDecoder();
  for (let i = 0; i < total; i++) {
    if (off + 46 > bytes.byteLength || dv.getUint32(off, true) !== 0x02014b50) {
      findings.push({ finding: "truncated", entry: null });
      break;
    }
    const flags = dv.getUint16(off + 8, true);
    const csize = dv.getUint32(off + 20, true);
    const usize = dv.getUint32(off + 24, true);
    const nlen = dv.getUint16(off + 28, true);
    const elen = dv.getUint16(off + 30, true);
    const clen = dv.getUint16(off + 32, true);
    const extAttr = dv.getUint32(off + 38, true);
    if (off + 46 + nlen > bytes.byteLength) {
      findings.push({ finding: "truncated", entry: null });
      break;
    }
    const name = dec.decode(bytes.subarray(off + 46, off + 46 + nlen));
    if (flags & 1) findings.push({ finding: "encrypted", entry: name });
    // Streaming extractors read the local header, not the central directory: both must agree.
    const local = dv.getUint32(off + 42, true);
    if (local + 30 <= bytes.byteLength && dv.getUint32(local, true) === 0x04034b50) {
      const lnlen = dv.getUint16(local + 26, true);
      const localName = dec.decode(
        bytes.subarray(local + 30, Math.min(bytes.byteLength, local + 30 + lnlen)),
      );
      if (localName !== name) {
        findings.push({ finding: "header-mismatch", entry: name });
        const p = unsafePath(localName);
        if (p) findings.push({ finding: p, entry: localName });
      }
    } else findings.push({ finding: "header-mismatch", entry: name });
    const mode = extAttr >>> 16;
    const type: ArchiveEntry["type"] =
      (mode & 0o170000) === 0o120000 ? "symlink" : name.endsWith("/") ? "directory" : "file";
    if (entries.length < limits.maxEntries)
      entries.push({ name, size: usize, compressedSize: csize, type });
    off += 46 + nlen + elen + clen;
  }
  return finish("zip", entries, total, bytes.byteLength, findings, limits);
}

function tar(bytes: Uint8Array, limits: ArchiveLimits, compressed: number): ArchiveReport {
  const findings: ArchiveReport["findings"] = [];
  const entries: ArchiveEntry[] = [];
  const dec = new TextDecoder();
  const field = (o: number, n: number) =>
    dec.decode(bytes.subarray(o, o + n)).replace(/\0.*$/s, "");
  let off = 0;
  let total = 0;
  while (off + 512 <= bytes.byteLength) {
    if (bytes.subarray(off, off + 512).every((b) => b === 0)) break;
    const prefix = field(off + 345, 155);
    const name = prefix ? `${prefix}/${field(off, 100)}` : field(off, 100);
    const size = Number.parseInt(field(off + 124, 12).trim() || "0", 8);
    if (!Number.isFinite(size) || size < 0) {
      findings.push({ finding: "truncated", entry: name });
      break;
    }
    const flag = String.fromCharCode(bytes[off + 156] ?? 0);
    const type: ArchiveEntry["type"] =
      flag === "0" || flag === "\0"
        ? "file"
        : flag === "5"
          ? "directory"
          : flag === "2"
            ? "symlink"
            : flag === "1"
              ? "hardlink"
              : "other";
    total++;
    // PAX (x, g) and GNU long-name (L, K) headers rename the next entry; others are special files.
    if (type === "other") findings.push({ finding: "unsupported-entry", entry: name });
    if (entries.length < limits.maxEntries)
      entries.push({ name, size: type === "file" ? size : 0, compressedSize: null, type });
    off += 512 + Math.ceil(size / 512) * 512;
  }
  if (off > bytes.byteLength) findings.push({ finding: "truncated", entry: null });
  return finish("tar", entries, total, compressed, findings, limits);
}

/**
 * Inspect an archive's directory. For gzip only the trailer's declared size is read (the
 * compressed stream is never inflated), so a `.tar.gz` reports the gzip ratio, not its members.
 */
export function inspectArchive(
  bytes: Uint8Array,
  limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS,
): ArchiveReport | null {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return zip(bytes, limits);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (bytes.byteLength < 18)
      return finish(
        "gzip",
        [],
        0,
        bytes.byteLength,
        [{ finding: "truncated", entry: null }],
        limits,
      );
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const isize = dv.getUint32(bytes.byteLength - 4, true);
    return finish(
      "gzip",
      [{ name: "(stream)", size: isize, compressedSize: bytes.byteLength, type: "file" }],
      1,
      bytes.byteLength,
      [],
      limits,
    );
  }
  if (bytes.byteLength >= 512 && String.fromCharCode(...bytes.subarray(257, 262)) === "ustar")
    return tar(bytes, limits, bytes.byteLength);
  return null;
}
