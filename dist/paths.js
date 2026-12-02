/**
 * Project-relative path handling and glob matching.
 *
 * Every path the engines see is POSIX, project-relative, and contained: no absolute path, no
 * `..` segment, no empty segment. Policies, graphs and analyzer output are all checked with
 * `isSafeRelativePath` before use, because a graph or policy may come from an untrusted source
 * and a path that escapes the root would let a rule read outside the repository.
 */
/** Matches `\`, a leading `/`, a drive letter, `..`/`.` segments or an empty segment. */
export function isSafeRelativePath(value) {
    if (value.length === 0 || value.length > 4096)
        return false;
    if (value.includes("\\") || value.includes("\0"))
        return false;
    if (value.startsWith("/") || /^[A-Za-z]:/.test(value))
        return false;
    const segments = value.endsWith("/") ? value.slice(0, -1).split("/") : value.split("/");
    return segments.every((s) => s.length > 0 && s !== "." && s !== "..");
}
export function basenameOf(path) {
    return path.slice(path.lastIndexOf("/") + 1);
}
export function dirnameOf(path) {
    const at = path.lastIndexOf("/");
    return at === -1 ? "" : path.slice(0, at);
}
/** Joins and normalises POSIX segments; returns undefined when the result leaves the root. */
export function joinRelative(base, specifier) {
    const out = base === "" ? [] : base.split("/");
    for (const segment of specifier.split("/")) {
        if (segment === "" || segment === ".")
            continue;
        if (segment === "..") {
            if (out.length === 0)
                return undefined;
            out.pop();
            continue;
        }
        out.push(segment);
    }
    return out.join("/");
}
/** `true` when `path` is `root` itself or inside the directory `root`. */
export function isWithin(path, root) {
    const r = root.endsWith("/") ? root.slice(0, -1) : root;
    return path === r || path.startsWith(`${r}/`);
}
const globCache = new Map();
/**
 * Compiles a glob to an anchored RegExp. Supported: `**` (zero or more whole segments), `*`
 * (within one segment), `?`, and `{a,b}` alternatives (not nested). A pattern ending in `/` is a
 * directory prefix: `docs/` matches everything under `docs`. Everything else is literal.
 */
export function globToRegExp(glob) {
    const cached = globCache.get(glob);
    if (cached)
        return cached;
    const pattern = glob.endsWith("/") ? `${glob}**` : glob;
    let source = "";
    for (let i = 0; i < pattern.length; i++) {
        const c = pattern[i];
        if (c === "*") {
            if (pattern[i + 1] === "*") {
                const atSegmentStart = i === 0 || pattern[i - 1] === "/";
                const atSegmentEnd = i + 2 === pattern.length || pattern[i + 2] === "/";
                if (atSegmentStart && atSegmentEnd) {
                    // `**/` matches zero or more leading segments; a trailing `**` matches the rest.
                    if (pattern[i + 2] === "/") {
                        source += "(?:[^/]+/)*";
                        i += 2;
                    }
                    else {
                        source += ".*";
                        i += 1;
                    }
                    continue;
                }
                source += "[^/]*";
                i += 1;
                continue;
            }
            source += "[^/]*";
        }
        else if (c === "?") {
            source += "[^/]";
        }
        else if (c === "{") {
            const end = pattern.indexOf("}", i);
            if (end === -1) {
                source += "\\{";
                continue;
            }
            const alternatives = pattern
                .slice(i + 1, end)
                .split(",")
                .map((alt) => alt.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"));
            source += `(?:${alternatives.join("|")})`;
            i = end;
        }
        else {
            source += c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
        }
    }
    const compiled = new RegExp(`^${source}$`);
    globCache.set(glob, compiled);
    return compiled;
}
export function matchesAny(path, globs) {
    return globs.some((glob) => globToRegExp(glob).test(path));
}
/** Compiles a policy-supplied regular expression; returns an error message instead of throwing. */
export function compileRegex(source, flags = "") {
    if (source.length > 512)
        return "regular expression longer than 512 characters";
    if (!/^[gimsuy]*$/.test(flags))
        return `unsupported regular-expression flags "${flags}"`;
    try {
        return new RegExp(source, flags);
    }
    catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}
/** Stable byte-order comparison, so output does not depend on the host locale. */
export function compareStrings(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}
