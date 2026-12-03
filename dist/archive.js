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
const LIMITS_TEXT = {
    zip: [
        "declared names and sizes are read, not verified by inflating; an extractor must enforce its own byte budget",
        "ZIP64 archives and data descriptors are reported as truncated, not parsed",
    ],
    tar: [
        "plain (uncompressed) TAR only; PAX, GNU long-name and special entries are findings, not interpreted",
        "sizes are declared header values",
    ],
    gzip: [
        "only the trailer's declared size (modulo 4 GiB, writer-controlled) is read; the compressed contents, including a .tar.gz's members, are not inspected",
        "inspect the decompressed archive again after decompressing it with a byte budget",
    ],
};
export const DEFAULT_ARCHIVE_LIMITS = {
    maxEntries: 10_000,
    maxRatio: 100,
    maxUncompressedBytes: 1024 * 1024 * 1024,
};
function unsafePath(name) {
    const n = name.replace(/\\/g, "/");
    if (n.startsWith("/") || /^[A-Za-z]:/.test(n))
        return "absolute-path";
    if (n.split("/").some((s) => s === ".."))
        return "path-traversal";
    return null;
}
function finish(format, entries, total, compressed, findings, limits) {
    const declared = entries.reduce((s, e) => s + e.size, 0);
    for (const e of entries) {
        const p = unsafePath(e.name);
        if (p)
            findings.push({ finding: p, entry: e.name });
        if (e.type === "symlink" || e.type === "hardlink")
            findings.push({ finding: "link-entry", entry: e.name });
    }
    if (total > limits.maxEntries)
        findings.push({ finding: "too-many-entries", entry: null });
    if (declared > limits.maxUncompressedBytes ||
        (compressed > 0 && declared / compressed > limits.maxRatio))
        findings.push({ finding: "bomb-ratio", entry: null });
    return {
        format,
        entries,
        totalEntries: total,
        declaredUncompressedBytes: declared,
        findings,
        noFindings: findings.length === 0,
        coverage: format === "gzip" ? "trailer-only" : "metadata",
        extractionSafe: false,
        limitations: LIMITS_TEXT[format],
    };
}
function zip(bytes, limits) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const findings = [];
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
    const entries = [];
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
        if (flags & 1)
            findings.push({ finding: "encrypted", entry: name });
        // Streaming extractors read the local header, not the central directory: both must agree.
        const local = dv.getUint32(off + 42, true);
        if (local + 30 <= bytes.byteLength && dv.getUint32(local, true) === 0x04034b50) {
            const lnlen = dv.getUint16(local + 26, true);
            const localName = dec.decode(bytes.subarray(local + 30, Math.min(bytes.byteLength, local + 30 + lnlen)));
            if (localName !== name) {
                findings.push({ finding: "header-mismatch", entry: name });
                const p = unsafePath(localName);
                if (p)
                    findings.push({ finding: p, entry: localName });
            }
        }
        else
            findings.push({ finding: "header-mismatch", entry: name });
        const mode = extAttr >>> 16;
        const type = (mode & 0o170000) === 0o120000 ? "symlink" : name.endsWith("/") ? "directory" : "file";
        if (entries.length < limits.maxEntries)
            entries.push({ name, size: usize, compressedSize: csize, type });
        off += 46 + nlen + elen + clen;
    }
    return finish("zip", entries, total, bytes.byteLength, findings, limits);
}
function tar(bytes, limits, compressed) {
    const findings = [];
    const entries = [];
    const dec = new TextDecoder();
    const field = (o, n) => dec.decode(bytes.subarray(o, o + n)).replace(/\0.*$/s, "");
    let off = 0;
    let total = 0;
    while (off + 512 <= bytes.byteLength) {
        if (bytes.subarray(off, off + 512).every((b) => b === 0))
            break;
        const prefix = field(off + 345, 155);
        const name = prefix ? `${prefix}/${field(off, 100)}` : field(off, 100);
        const size = Number.parseInt(field(off + 124, 12).trim() || "0", 8);
        if (!Number.isFinite(size) || size < 0) {
            findings.push({ finding: "truncated", entry: name });
            break;
        }
        const flag = String.fromCharCode(bytes[off + 156] ?? 0);
        const type = flag === "0" || flag === "\0"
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
        if (type === "other")
            findings.push({ finding: "unsupported-entry", entry: name });
        if (entries.length < limits.maxEntries)
            entries.push({ name, size: type === "file" ? size : 0, compressedSize: null, type });
        off += 512 + Math.ceil(size / 512) * 512;
    }
    if (off > bytes.byteLength)
        findings.push({ finding: "truncated", entry: null });
    return finish("tar", entries, total, compressed, findings, limits);
}
/**
 * Inspect an archive's directory. For gzip only the trailer's declared size is read (the
 * compressed stream is never inflated), so a `.tar.gz` reports the gzip ratio, not its members.
 */
export function inspectArchive(bytes, limits = DEFAULT_ARCHIVE_LIMITS) {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b)
        return zip(bytes, limits);
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        if (bytes.byteLength < 18)
            return finish("gzip", [], 0, bytes.byteLength, [{ finding: "truncated", entry: null }], limits);
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const isize = dv.getUint32(bytes.byteLength - 4, true);
        return finish("gzip", [{ name: "(stream)", size: isize, compressedSize: bytes.byteLength, type: "file" }], 1, bytes.byteLength, [], limits);
    }
    if (bytes.byteLength >= 512 && String.fromCharCode(...bytes.subarray(257, 262)) === "ustar")
        return tar(bytes, limits, bytes.byteLength);
    return null;
}
