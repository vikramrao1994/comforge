/**
 * Repository and worktree identity, and the Git reads the indexer needs.
 *
 * Every call is an argv spawn (no shell) with `GIT_OPTIONAL_LOCKS=0`, so reading
 * never takes the index lock away from the owner's own git commands. The index file
 * lives inside the resolved worktree root, never next to the caller's cwd: a process
 * started in a subdirectory, or in another worktree, cannot open the wrong index.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";
import { isolatedGitEnv } from "./gitEnvironment.js";
export class GitUnavailableError extends Error {
    constructor(message) {
        super(message);
        this.name = "GitUnavailableError";
    }
}
export function runGit(cwd, args, maxBuffer = 64 * 1024 * 1024) {
    const proc = spawnSync("git", ["-c", "core.quotepath=off", ...args], {
        cwd,
        // `cwd` names the repository; an inherited hook GIT_DIR must not override it.
        env: {
            ...isolatedGitEnv(process.env),
            GIT_OPTIONAL_LOCKS: "0",
            GIT_TERMINAL_PROMPT: "0",
            LC_ALL: "C",
        },
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer,
    });
    if (proc.error)
        throw new GitUnavailableError(`git ${args[0]} could not run: ${proc.error.message}`);
    if (proc.status !== 0) {
        // Only the exit code and the first stderr line: stderr never carries document content.
        const first = proc.stderr.toString().split("\n")[0]?.slice(0, 200) ?? "";
        throw new GitUnavailableError(`git ${args[0]} failed (exit ${proc.status}): ${first}`);
    }
    return proc.stdout.toString();
}
/**
 * Resolve the worktree containing `startDir`. Throws when `startDir` is not inside a
 * Git worktree — there is no cwd fallback.
 */
export function resolveRepository(startDir) {
    const out = runGit(startDir, [
        "rev-parse",
        "--show-toplevel",
        "--absolute-git-dir",
        "--git-common-dir",
    ]);
    const [top, gitDir, common] = out.split("\n");
    if (!top || !gitDir || !common)
        throw new GitUnavailableError("git rev-parse returned no repository");
    const root = realpathSync(top);
    return {
        root,
        worktreeGitDir: realpathSync(gitDir),
        commonGitDir: realpathSync(path.isAbsolute(common) ? common : path.join(startDir, common)),
    };
}
export function readHead(root) {
    let head = null;
    try {
        head = runGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"]).trim() || null;
    }
    catch {
        head = null; // unborn branch
    }
    let branch = null;
    try {
        branch = runGit(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]).trim() || null;
    }
    catch {
        branch = null; // detached
    }
    return { head, branch, detached: branch === null && head !== null };
}
/** `path → blob oid` for every entry of HEAD's tree under the pathspecs. */
export function listHeadBlobs(root, head, pathspecs) {
    const blobs = new Map();
    if (!head)
        return blobs;
    const out = runGit(root, ["ls-tree", "-r", "-z", "--full-tree", head, "--", ...pathspecs]);
    for (const record of out.split("\0")) {
        if (!record)
            continue;
        const tab = record.indexOf("\t");
        const meta = record.slice(0, tab).split(" ");
        if (meta[1] !== "blob")
            continue;
        blobs.set(record.slice(tab + 1), meta[2] ?? "");
    }
    return blobs;
}
/** Paths tracked in the git index (staged view) under the pathspecs. */
export function listIndexedPaths(root, pathspecs) {
    return runGit(root, ["ls-files", "-z", "--cached", "--full-name", "--", ...pathspecs])
        .split("\0")
        .filter(Boolean);
}
/** Untracked, not-ignored paths under the pathspecs (respects .gitignore). */
export function listUntrackedPaths(root, pathspecs) {
    return runGit(root, [
        "ls-files",
        "-z",
        "--others",
        "--exclude-standard",
        "--full-name",
        "--",
        ...pathspecs,
    ])
        .split("\0")
        .filter(Boolean);
}
/**
 * Last commit touching each path, newest first, in one history walk. Only paths in
 * `wanted` are recorded. Used when HEAD changes, never per query.
 */
export function listLastCommits(root, head, pathspecs, wanted) {
    const result = new Map();
    if (!head || wanted.size === 0)
        return result;
    const out = runGit(root, [
        "log",
        "--no-renames",
        "--format=%x01%H%x09%cI",
        "--name-only",
        "-z",
        head,
        "--",
        ...pathspecs,
    ], 256 * 1024 * 1024);
    let current = null;
    for (const token of out.split("\0")) {
        if (!token)
            continue;
        let rest = token;
        const marker = rest.lastIndexOf("\x01");
        if (marker !== -1) {
            const [oid, date] = rest
                .slice(marker + 1)
                .split("\n")[0]
                ?.split("\t") ?? [];
            current = oid && date ? { oid, date } : null;
            rest = rest
                .slice(marker + 1)
                .split("\n")
                .slice(1)
                .join("\n");
        }
        const name = rest.replace(/^\n+/, "");
        if (current && name && wanted.has(name) && !result.has(name))
            result.set(name, current);
    }
    return result;
}
/** Git's blob id for `bytes` (sha1 of "blob <len>\0" + content). */
export function gitBlobOid(bytes) {
    const hasher = createHash("sha1");
    hasher.update(`blob ${bytes.byteLength}\0`);
    hasher.update(bytes);
    return hasher.digest("hex");
}
