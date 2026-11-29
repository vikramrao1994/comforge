/**
 * Allowlisted, Git-aware discovery of indexable documentation.
 *
 * Candidates come only from git (tracked paths plus untracked, not-ignored paths)
 * under the policy's pathspecs, and then pass an explicit predicate. Nothing walks the
 * filesystem, and no request can widen the allowlist: the policy comes from the host's
 * trusted configuration, never from a search or get input.
 *
 * Content identity is the git blob id of the working-tree bytes, computed on every
 * scan. Git status strings and mtimes are deliberately not trusted: two edits to an
 * already-modified file leave the status unchanged but change the blob id.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { gitBlobOid, listHeadBlobs, listIndexedPaths, listUntrackedPaths, readHead, } from "./repository.js";
/** Rejects absolute paths, traversal, control characters and backslashes. */
export function isSafeRelativePath(p) {
    if (!p || p.length > 400 || p.startsWith("/") || p.includes("\\"))
        return false;
    // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
    if (/[\u0000-\u001f\u007f]/.test(p))
        return false;
    return p.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}
/** The allowlist predicate. Returns null when eligible, else the exclusion reason. */
export function classifyPath(p, policy) {
    if (!isSafeRelativePath(p))
        return "invalid-path";
    const segments = p.split("/");
    const name = segments[segments.length - 1] ?? "";
    if (name.startsWith(".env"))
        return "environment-file";
    if (segments.some((s) => policy.excludedSegments.includes(s)))
        return "excluded-directory";
    if (!name.toLowerCase().endsWith(".md"))
        return "not-markdown";
    if (policy.excludedFiles.includes(p))
        return "generated";
    if (policy.rootFiles.includes(p))
        return null;
    if (policy.prefixes.some((prefix) => p.startsWith(prefix)))
        return null;
    if (policy.shallowPrefixes.some((s) => p.startsWith(s.prefix) && segments.length === s.depth))
        return null;
    return "outside-allowlist";
}
export function isArchivePath(p, policy) {
    return p.split("/").includes(policy.archiveSegment);
}
function bump(exclusions, reason) {
    exclusions[reason] = (exclusions[reason] ?? 0) + 1;
}
/**
 * Read one candidate safely: the resolved real path must stay inside the worktree,
 * the file itself must not be a symlink, and it must be a regular file within the
 * size cap.
 */
function readCandidate(root, rel, maxBytes) {
    const absolute = path.join(root, rel);
    let stat;
    try {
        stat = lstatSync(absolute);
    }
    catch (error) {
        const code = error.code;
        return {
            reason: code === "ENOENT" || code === "ENOTDIR" ? "deleted-in-worktree" : "unreadable",
        };
    }
    if (stat.isSymbolicLink())
        return { reason: "symlink" };
    if (!stat.isFile())
        return { reason: "not-a-file" };
    if (stat.size > maxBytes)
        return { reason: "oversized" };
    try {
        const real = realpathSync(absolute);
        if (!real.startsWith(root + path.sep))
            return { reason: "symlink" };
        return { bytes: readFileSync(real) };
    }
    catch {
        return { reason: "unreadable" };
    }
}
export function scanRepository(root, policy) {
    const head = readHead(root);
    const pathspecs = [...policy.pathspecs];
    const headBlobs = listHeadBlobs(root, head.head, pathspecs);
    const indexed = new Set(listIndexedPaths(root, pathspecs));
    const untracked = listUntrackedPaths(root, pathspecs);
    const exclusions = {};
    const candidates = [];
    const all = [...new Set([...indexed, ...untracked])].sort();
    for (const rel of all) {
        const reason = classifyPath(rel, policy);
        if (reason) {
            if (reason !== "outside-allowlist")
                bump(exclusions, reason);
            continue;
        }
        const read = readCandidate(root, rel, policy.maxDocumentBytes);
        if ("reason" in read) {
            bump(exclusions, read.reason);
            continue;
        }
        const contentOid = gitBlobOid(read.bytes);
        const headOid = headBlobs.get(rel) ?? null;
        const gitState = headOid
            ? headOid === contentOid
                ? "committed"
                : "modified"
            : indexed.has(rel)
                ? "added"
                : "untracked";
        candidates.push({
            path: rel,
            bytes: read.bytes,
            contentOid,
            headOid,
            gitState,
            isArchive: isArchivePath(rel, policy),
        });
    }
    const hasher = createHash("sha256");
    hasher.update(`${head.head ?? "-"}\n${head.branch ?? "-"}\n`);
    for (const c of candidates)
        hasher.update(`${c.path}\0${c.contentOid}\0${c.gitState}\0${c.headOid ?? "-"}\n`);
    return { head, candidates, exclusions, digest: hasher.digest("hex") };
}
