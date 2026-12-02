/**
 * Repository facts: the working tree and Git state, read once and shared by every rule.
 *
 * Trust boundary: every path a rule asks about is checked to be a contained project-relative
 * path, reads resolve symlinks and refuse anything outside the root, and the walk never follows
 * a symlink. Git runs through an injected argv runner (no shell), so tests and hosts control it.
 * Nothing here writes: the engines never delete, move, rewrite or fix a file.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { compareStrings, isSafeRelativePath } from "./paths.js";
/** Largest file a rule reads as text; larger files are treated as unreadable. */
export const MAX_TEXT_BYTES = 16 * 1024 * 1024;
export function defaultGitRunner(root) {
    return (args) => {
        const r = spawnSync("git", args, {
            cwd: root,
            encoding: "utf8",
            maxBuffer: 256 * 1024 * 1024,
        });
        return { status: r.error ? null : r.status, stdout: r.stdout ?? "" };
    };
}
function nulFields(stdout) {
    return stdout.split("\0").filter((field) => field.length > 0);
}
/** Parses `git diff --cached --name-status -M -z`. */
export function parseStaged(stdout) {
    const fields = stdout.split("\0");
    const changes = [];
    for (let i = 0; i < fields.length;) {
        const status = fields[i]?.[0];
        if (!status) {
            i++;
            continue;
        }
        if (status === "R" || status === "C") {
            const from = fields[i + 1];
            const to = fields[i + 2];
            if (from && to)
                changes.push({ path: to, status, renamedFrom: from });
            i += 3;
            continue;
        }
        const file = fields[i + 1];
        if (file && (status === "A" || status === "M" || status === "D"))
            changes.push({ path: file, status });
        i += 2;
    }
    return changes;
}
export function openRepository(root, options = {}) {
    const absRoot = path.resolve(root);
    const realRoot = realpathSync(absRoot);
    const git = options.git ?? defaultGitRunner(absRoot);
    let available;
    let trackedCache;
    let stagedCache = options.staged;
    let deletedCache;
    const abs = (rel) => isSafeRelativePath(rel) ? path.join(absRoot, ...rel.split("/").filter(Boolean)) : undefined;
    /** The real path, only when it stays inside the real root. */
    const contained = (rel) => {
        const candidate = abs(rel);
        if (!candidate)
            return undefined;
        try {
            const real = realpathSync(candidate);
            return real === realRoot || real.startsWith(realRoot + path.sep) ? real : undefined;
        }
        catch {
            return undefined;
        }
    };
    const gitLines = (args) => {
        const r = git(args);
        return r.status === 0 ? nulFields(r.stdout) : undefined;
    };
    return {
        root: absRoot,
        realRoot,
        walk(prefixes, walkOptions) {
            const ignore = new Set(walkOptions.ignoreDirectories);
            const archive = new Set(walkOptions.archiveDirectories);
            const out = new Set();
            const visit = (relDir) => {
                const dir = abs(relDir);
                if (!dir)
                    return;
                let entries;
                try {
                    entries = readdirSync(dir, { withFileTypes: true });
                }
                catch {
                    return;
                }
                for (const entry of entries) {
                    const rel = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
                    if (entry.isDirectory()) {
                        if (ignore.has(entry.name) || archive.has(entry.name))
                            continue;
                        visit(rel);
                    }
                    else if (entry.isFile()) {
                        out.add(rel);
                    }
                    // Symlinks are never followed or reported: a link could point outside the root.
                }
            };
            for (const prefix of prefixes) {
                const trimmed = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
                if (trimmed === "") {
                    visit("");
                    continue;
                }
                if (!isSafeRelativePath(trimmed))
                    continue;
                if (trimmed.split("/").some((s) => ignore.has(s)))
                    continue;
                const target = abs(trimmed);
                if (!target)
                    continue;
                try {
                    const st = lstatSync(target);
                    if (st.isDirectory())
                        visit(trimmed);
                    else if (st.isFile())
                        out.add(trimmed);
                }
                catch {
                    // absent prefix: nothing to walk
                }
            }
            return [...out].sort(compareStrings);
        },
        exists(rel) {
            const target = abs(rel);
            if (!target)
                return false;
            try {
                lstatSync(target);
                return true;
            }
            catch {
                return false;
            }
        },
        isDirectory(rel) {
            const target = abs(rel);
            if (!target)
                return false;
            try {
                return lstatSync(target).isDirectory();
            }
            catch {
                return false;
            }
        },
        list(rel) {
            const target = rel === "" ? absRoot : abs(rel);
            if (!target)
                return [];
            try {
                return readdirSync(target, { withFileTypes: true })
                    .map((e) => ({ name: e.name, directory: e.isDirectory(), file: e.isFile() }))
                    .sort((a, b) => compareStrings(a.name, b.name));
            }
            catch {
                return [];
            }
        },
        readText(rel) {
            const real = contained(rel);
            if (!real)
                return undefined;
            try {
                const st = lstatSync(real);
                if (!st.isFile() || st.size > MAX_TEXT_BYTES)
                    return undefined;
                return readFileSync(real, "utf8");
            }
            catch {
                return undefined;
            }
        },
        readBytes(rel) {
            const real = contained(rel);
            if (!real)
                return undefined;
            try {
                const st = lstatSync(real);
                if (!st.isFile() || st.size > MAX_TEXT_BYTES)
                    return undefined;
                return new Uint8Array(readFileSync(real));
            }
            catch {
                return undefined;
            }
        },
        size(rel) {
            const real = contained(rel);
            if (!real)
                return undefined;
            try {
                const st = lstatSync(real);
                return st.isFile() ? st.size : undefined;
            }
            catch {
                return undefined;
            }
        },
        sha256(rel) {
            const real = contained(rel);
            if (!real)
                return undefined;
            try {
                return createHash("sha256").update(readFileSync(real)).digest("hex");
            }
            catch {
                return undefined;
            }
        },
        tracked() {
            trackedCache ??= gitLines(["ls-files", "-z"]) ?? [];
            return trackedCache;
        },
        staged() {
            if (stagedCache)
                return stagedCache;
            const r = git(["diff", "--cached", "--name-status", "-M", "-z"]);
            stagedCache = r.status === 0 ? parseStaged(r.stdout) : [];
            return stagedCache;
        },
        deleted() {
            deletedCache ??= [
                ...new Set(gitLines(["log", "--diff-filter=D", "--no-renames", "--format=", "--name-only", "-z"]) ??
                    []),
            ];
            return deletedCache;
        },
        gitAvailable() {
            available ??= git(["rev-parse", "--is-inside-work-tree"]).status === 0;
            return available;
        },
    };
}
