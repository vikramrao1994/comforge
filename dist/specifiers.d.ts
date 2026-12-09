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
/** Why a string cannot be used as an external specifier pattern, or `undefined` when it can. */
export declare function specifierPatternProblem(pattern: string): string | undefined;
/**
 * Whether an import `specifier` (written in `language`) is `pattern` or below it. Relative and
 * absolute specifiers never match: they name repository files.
 */
export declare function matchesSpecifier(specifier: string, pattern: string, language?: string): boolean;
export declare function matchesAnySpecifier(specifier: string, patterns: readonly string[], language?: string): boolean;
