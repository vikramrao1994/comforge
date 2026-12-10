/**
 * Where a checkout's Git directories are, found from the file system alone: the hook never runs
 * git. Shared by the decision log (runtime.ts) and the TDD state lookup (tdd.ts).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
/** The repository's Git directory shared by its worktrees, found without running git. */
export function gitCommonDir(start) {
    let dir = path.resolve(start || ".");
    for (let i = 0; i < 64; i++) {
        const dotgit = path.join(dir, ".git");
        if (existsSync(dotgit)) {
            try {
                if (statSync(dotgit).isDirectory())
                    return dotgit;
                const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotgit, "utf8"));
                if (!m)
                    return null;
                const gitdir = path.resolve(dir, m[1].trim());
                const common = path.join(gitdir, "commondir");
                return existsSync(common)
                    ? path.resolve(gitdir, readFileSync(common, "utf8").trim())
                    : gitdir;
            }
            catch {
                return null;
            }
        }
        const parent = path.dirname(dir);
        if (parent === dir)
            return null;
        dir = parent;
    }
    return null;
}
/** The working tree root above `start` (the directory holding `.git`), found without running git. */
export function worktreeRoot(start) {
    let dir = path.resolve(start || ".");
    for (let i = 0; i < 64; i++) {
        if (existsSync(path.join(dir, ".git")))
            return dir;
        const parent = path.dirname(dir);
        if (parent === dir)
            return null;
        dir = parent;
    }
    return null;
}
