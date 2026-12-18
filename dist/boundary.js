import { lstatSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";
export const DEFAULT_MAX_ENTRIES = 200_000;
const ENV_NAME = /^\.env(?:$|[.-])/i;
const ENV_TEMPLATE = /\.(?:example|sample|template|dist|defaults?)$/i;
function inside(root, target) {
    const rel = path.relative(root, target);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
/** Where a link points, resolved without opening it; a dangling link by its own text. */
function resolvedTarget(file) {
    try {
        return realpathSync(file);
    }
    catch {
        return path.resolve(path.dirname(file), readlinkSync(file));
    }
}
export function scanCheckoutBoundary(checkout, options = {}) {
    const max = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    const root = realpathSync(checkout);
    const problems = [];
    const envFiles = [];
    let scanned = 0;
    const name = (abs) => path.relative(root, abs).split(path.sep).join("/").slice(0, 160);
    // Depth-first over the whole tree, installed packages included: a link one level down is a
    // link all the same. Bounded by `max` entries, and refused when the bound is reached.
    const stack = [root];
    while (stack.length > 0) {
        const dir = stack.pop();
        let entries;
        try {
            entries = readdirSync(dir);
        }
        catch {
            problems.push({ problem: "unreadable", name: name(dir) || "." });
            continue;
        }
        for (const entry of entries) {
            scanned += 1;
            if (scanned > max) {
                problems.push({ problem: "scan-incomplete", name: "." });
                return { ok: false, problems: problems.slice(0, 20), scanned: max, envFiles };
            }
            // The checkout's own Git metadata is watched separately (its config and hooks).
            if (dir === root && entry === ".git")
                continue;
            const abs = path.join(dir, entry);
            let st;
            try {
                st = lstatSync(abs);
            }
            catch {
                problems.push({ problem: "unreadable", name: name(abs) });
                continue;
            }
            if (st.isSymbolicLink()) {
                let target;
                try {
                    target = resolvedTarget(abs);
                }
                catch {
                    problems.push({ problem: "unreadable", name: name(abs) });
                    continue;
                }
                if (!inside(root, target))
                    problems.push({
                        problem: ENV_NAME.test(entry) ? "env-link" : "link-outside",
                        name: name(abs),
                    });
                continue;
            }
            if (st.isDirectory())
                stack.push(abs);
            else if (st.isFile() &&
                ENV_NAME.test(entry) &&
                !ENV_TEMPLATE.test(entry) &&
                envFiles.length < 50)
                envFiles.push(name(abs));
        }
    }
    return { ok: problems.length === 0, problems: problems.slice(0, 20), scanned, envFiles };
}
