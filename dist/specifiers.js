/**
 * External specifier matching for the policy rules that name packages and built-ins
 * (`restricted-dependency` `packages`, `resource-ownership` `specifiers`).
 *
 * An external specifier is matched by segments, never as a file path and never by string prefix:
 *
 * - `pkg` matches `pkg` and every subpath `pkg/…`, never `pkg-other`;
 * - `@scope/pkg` matches that package and its subpaths; `@scope/*` matches every package of the
 *   scope;
 * - `pkg/sub` matches that subpath and the subpaths below it, never `pkg` itself;
 * - a Node built-in has one identity with or without `node:` (`fs`, `node:fs`, `fs/promises`);
 * - any other scheme (`bun:sqlite`, `jsr:@std/path`) is compared as written;
 * - Rust paths are split on `::` (`serde` matches `serde::de::Visitor`);
 * - Go import paths are split on `/` and compared as written (`github.com/lib/pq`, `database/sql`):
 *   a Go `os` or `crypto` is the Go standard library, never a Node built-in.
 *
 * Anything else (`*`, `**`, `node_modules/…`, a relative path) is not a package pattern and is
 * refused when the policy is loaded, so an unsupported pattern never passes silently.
 */
/** Node built-ins that are importable without the `node:` scheme (stable since Node 16). */
const NODE_BUILTINS = new Set([
    "assert",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "domain",
    "events",
    "fs",
    "http",
    "http2",
    "https",
    "inspector",
    "module",
    "net",
    "os",
    "path",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "repl",
    "stream",
    "string_decoder",
    "sys",
    "timers",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
]);
const SEGMENT = /^[A-Za-z0-9_.~$-][A-Za-z0-9_.~$+-]*$/;
const SCHEME = /^([a-z][a-z0-9+.-]*):(.+)$/;
/** Why a string cannot be used as an external specifier pattern, or `undefined` when it can. */
export function specifierPatternProblem(pattern) {
    if (pattern.startsWith(".") || pattern.startsWith("/"))
        return "a relative or absolute path is a repository file, not a package; name it in `to` or `files`";
    if (/(^|\/)node_modules(\/|$)/.test(pattern))
        return "installed package paths are not analyzed; name the package itself (for example `@scope/pkg`)";
    if (pattern.includes("::")) {
        const segments = pattern.replace(/^::/, "").split("::");
        return segments.every((s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s))
            ? undefined
            : "a Rust path pattern is `crate` or `crate::module…` without wildcards";
    }
    const scheme = SCHEME.exec(pattern);
    const body = scheme ? scheme[2] : pattern;
    const segments = body.split("/");
    if (body.startsWith("@")) {
        const [scope, name, ...rest] = segments;
        if (!scope || scope.length < 2 || !SEGMENT.test(scope.slice(1)))
            return "a scoped package pattern is `@scope/name`, `@scope/name/subpath` or `@scope/*`";
        if (name === "*" && rest.length === 0)
            return undefined;
        if (!name || !SEGMENT.test(name))
            return "a scoped package pattern is `@scope/name`, `@scope/name/subpath` or `@scope/*`";
        return rest.every((s) => SEGMENT.test(s))
            ? undefined
            : "subpath segments cannot contain wildcards";
    }
    return segments.every((s) => SEGMENT.test(s))
        ? undefined
        : "a package pattern is `name`, `name/subpath`, `@scope/name` or `@scope/*`; wildcards other than `@scope/*` are not supported";
}
/** A specifier's canonical segments: built-ins carry `node:`, Rust paths split on `::`. */
function canonicalSegments(specifier, language) {
    if (language === "go")
        return specifier.split("/");
    if (language === "rust" || specifier.includes("::"))
        return specifier.replace(/^::/, "").split("::");
    const scheme = SCHEME.exec(specifier);
    if (scheme) {
        if (scheme[1] === "node")
            return withNodeScheme(scheme[2].split("/"));
        return [
            `${scheme[1]}:${scheme[2].split("/")[0]}`,
            ...scheme[2].split("/").slice(1),
        ];
    }
    const segments = specifier.split("/");
    if (specifier.startsWith("@") && segments.length >= 2)
        return [`${segments[0]}/${segments[1]}`, ...segments.slice(2)];
    if (NODE_BUILTINS.has(segments[0]))
        return withNodeScheme(segments);
    return segments;
}
function withNodeScheme(segments) {
    return [`node:${segments[0]}`, ...segments.slice(1)];
}
/**
 * Whether an import `specifier` (written in `language`) is `pattern` or below it. Relative and
 * absolute specifiers never match: they name repository files.
 */
export function matchesSpecifier(specifier, pattern, language) {
    if (specifier.startsWith(".") || specifier.startsWith("/"))
        return false;
    const spec = canonicalSegments(specifier, language);
    if (/^@[^/]+\/\*$/.test(pattern)) {
        const scope = pattern.slice(0, pattern.indexOf("/"));
        return (spec[0] ?? "").startsWith(`${scope}/`);
    }
    const want = canonicalSegments(pattern, language === "go" ? "go" : language === "rust" || pattern.includes("::") ? "rust" : undefined);
    if (want.length > spec.length)
        return false;
    return want.every((segment, i) => spec[i] === segment);
}
export function matchesAnySpecifier(specifier, patterns, language) {
    return patterns.some((p) => matchesSpecifier(specifier, p, language));
}
