import { parseManifest, sha256Hex } from "./manifest.js";
/**
 * How artifacts are referenced from GitHub text: one managed comment per publication, readable by
 * a person (a table, inline previews of raster images) and by a machine (one hidden marker per
 * artifact carrying its manifest, plus one operation marker for idempotent replay).
 *
 * Everything parsed back from a comment is untrusted: a marker is only a claim until the comment's
 * author is checked against the trusted publishers and the bytes are verified.
 */
const ARTIFACT_MARKER = "comforge-artifact v1";
const OPERATION_MARKER = "comforge-artifacts v1";
const ARTIFACT_RE = /<!-- comforge-artifact v1 ([A-Za-z0-9_-]{16,8192}) -->/g;
const OPERATION_RE = /<!-- comforge-artifacts v1 op=([0-9a-f]{32}) -->\s*$/;
const ATTACHMENT_RE = /https:\/\/github\.com\/user-attachments\/(assets|files)\/([0-9a-f-]{36}|[0-9]{1,20})(?:\/([^\s)"'<>]{1,255}))?/g;
const IMAGE_ALT_RE = /!\[(art_[0-9a-f]{24})[^\]]*\]\((https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36})\)/g;
const b64url = (s) => Buffer.from(s, "utf8").toString("base64url");
const unb64url = (s) => Buffer.from(s, "base64url").toString("utf8");
/**
 * The identity of one publication: the same files to the same place replay, never duplicate.
 * `migrated` lists the ids the publication republishes in new storage (a manifest whose
 * `supersedes` is its own id); it is part of the key only when
 * non-empty, so every publication without a migration keeps the key it always had, and a
 * migration is a new publication instead of a replay of the original.
 */
export function operationId(repository, target, manifestIds, migrated = []) {
    const parts = [OPERATION_MARKER, repository.toLowerCase(), target, ...[...manifestIds].sort()];
    if (migrated.length > 0)
        parts.push("migrated", ...[...migrated].sort());
    return sha256Hex(parts.join("\n")).slice(0, 32);
}
function humanSize(n) {
    if (n < 1024)
        return `${n} B`;
    if (n < 1024 * 1024)
        return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
/** Markdown table cell: no pipes, newlines or HTML comment openers from a filename. */
function cell(s) {
    return s
        .replace(/[|\r\n]/g, " ")
        .replace(/<!--/g, "&lt;!--")
        .replace(/[<>]/g, (c) => (c === "<" ? "&lt;" : "&gt;"));
}
/** Markdown link text: a filename can never close the link, start another or format the cell. */
function linkText(s) {
    return cell(s).replace(/[\\`*_[\]()!#]/g, (c) => `\\${c}`);
}
/** Raster images GitHub renders in a comment; SVG is active content and never rendered. */
const PREVIEWABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** GitHub's own limit for images shown in comments. */
const PREVIEW_MAX_BYTES = 10 * 1024 * 1024;
export function composeComment(input) {
    if (input.note?.includes("<!-- comforge-artifact"))
        throw new Error("the note cannot carry a Comforge marker");
    const lines = [];
    if (input.note)
        lines.push(input.note.trim(), "");
    lines.push("**Artifacts** (published with Comforge; evidence only, not an approval or authorization)", "");
    lines.push("| File | Type | Size | SHA-256 | Purpose | Commit | Id |", "|---|---|---|---|---|---|---|");
    const writers = (m) => m.storage.provider === "github-release-asset" && m.storage.audience === "writers";
    const name = (m) => {
        const href = input.links?.[m.id];
        if (!href)
            return cell(m.filename);
        return `[${linkText(m.filename)}](${href})${writers(m) ? " (push access)" : ""}`;
    };
    for (const m of input.manifests)
        lines.push(`| ${name(m)} | ${cell(m.mime)} | ${humanSize(m.bytes)} | \`${m.sha256.slice(0, 12)}…\` | ${m.purpose} | ${m.commit ? `\`${m.commit.slice(0, 12)}\`` : "—"} | \`${m.id}\` |`);
    lines.push("", "Open a file by its name (needs read access to this repository, or push access where marked), or pull and verify it with `comforge artifacts pull`.");
    const previews = [];
    for (const m of input.manifests) {
        const attach = m.storage.provider === "github-attachment" ? input.attachPaths?.[m.id] : undefined;
        const asset = m.storage.provider === "github-release-asset" &&
            PREVIEWABLE.has(m.mime) &&
            m.bytes <= PREVIEW_MAX_BYTES
            ? input.links?.[m.id]
            : undefined;
        const src = attach ?? asset;
        if (src)
            previews.push([m, src]);
    }
    if (previews.length > 0) {
        lines.push("");
        // Alt text carries no brackets: readers resolve an attachment's URL from `![<id> …](url)`.
        for (const [m, src] of previews)
            lines.push(`![${m.id} ${cell(m.filename).replace(/[[\]()]/g, "")}](${src})`, "");
    }
    lines.push("");
    for (const m of input.manifests)
        lines.push(`<!-- ${ARTIFACT_MARKER} ${b64url(JSON.stringify(m))} -->`);
    lines.push(`<!-- ${OPERATION_MARKER} op=${input.operation} -->`);
    return lines.join("\n");
}
export function parseComment(body) {
    const op = OPERATION_RE.exec(body)?.[1] ?? null;
    const urls = new Map();
    // The preview block follows the note and the table, so the last image for an id is the one
    // Comforge wrote: an earlier match (in a note) can never choose the URL.
    for (const m of body.matchAll(IMAGE_ALT_RE))
        if (m[1] && m[2])
            urls.set(m[1], m[2]);
    const manifests = [];
    let invalid = 0;
    for (const m of body.matchAll(ARTIFACT_RE)) {
        let value;
        try {
            value = JSON.parse(unb64url(m[1]));
        }
        catch {
            invalid++;
            continue;
        }
        const parsed = parseManifest(value);
        if (!parsed) {
            invalid++;
            continue;
        }
        if (parsed.storage.provider === "github-attachment" && parsed.storage.url === null) {
            const url = urls.get(parsed.id);
            if (url)
                parsed.storage = { provider: "github-attachment", url };
        }
        manifests.push(parsed);
    }
    return { operation: op, manifests, invalidMarkers: invalid };
}
function safeDecode(s) {
    try {
        return decodeURIComponent(s);
    }
    catch {
        return s;
    }
}
/**
 * Human-uploaded attachments in a body, outside Comforge comments: discovered so an agent sees a
 * mockup a person dropped into an issue, with no manifest (size and digest are learned on pull).
 */
export function discoverUnmanaged(body) {
    const managed = new Set();
    for (const m of body.matchAll(IMAGE_ALT_RE))
        if (m[2])
            managed.add(m[2]);
    const out = new Map();
    for (const m of body.matchAll(ATTACHMENT_RE)) {
        const url = m[0];
        if (managed.has(url) || out.has(url))
            continue;
        out.set(url, {
            url,
            kind: m[1] === "files" ? "file" : "asset",
            name: m[3] ? safeDecode(m[3]) : null,
        });
    }
    return [...out.values()];
}
