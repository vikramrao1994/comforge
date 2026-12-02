/**
 * Project-relative path handling and glob matching.
 *
 * Every path the engines see is POSIX, project-relative, and contained: no absolute path, no
 * `..` segment, no empty segment. Policies, graphs and analyzer output are all checked with
 * `isSafeRelativePath` before use, because a graph or policy may come from an untrusted source
 * and a path that escapes the root would let a rule read outside the repository.
 */
/** Matches `\`, a leading `/`, a drive letter, `..`/`.` segments or an empty segment. */
export declare function isSafeRelativePath(value: string): boolean;
export declare function basenameOf(path: string): string;
export declare function dirnameOf(path: string): string;
/** Joins and normalises POSIX segments; returns undefined when the result leaves the root. */
export declare function joinRelative(base: string, specifier: string): string | undefined;
/** `true` when `path` is `root` itself or inside the directory `root`. */
export declare function isWithin(path: string, root: string): boolean;
/**
 * Compiles a glob to an anchored RegExp. Supported: `**` (zero or more whole segments), `*`
 * (within one segment), `?`, and `{a,b}` alternatives (not nested). A pattern ending in `/` is a
 * directory prefix: `docs/` matches everything under `docs`. Everything else is literal.
 */
export declare function globToRegExp(glob: string): RegExp;
export declare function matchesAny(path: string, globs: readonly string[]): boolean;
/** Compiles a policy-supplied regular expression; returns an error message instead of throwing. */
export declare function compileRegex(source: string, flags?: string): RegExp | string;
/** Stable byte-order comparison, so output does not depend on the host locale. */
export declare function compareStrings(a: string, b: string): number;
