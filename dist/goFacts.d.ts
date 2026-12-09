/**
 * Pure Go facts for the Go analyzer: build constraints, import path checks, string literal
 * decoding, and the `go.mod`, `go.work` and `vendor/modules.txt` formats. No I/O and no parser:
 * every function takes text and returns data, so each rule is tested on its own.
 *
 * Each rule follows the official Go toolchain (`go/build`, `go/build/constraint` and
 * `golang.org/x/mod`) as of the release named in `goStdlib.ts`; where Go is stricter or looser,
 * the difference is stated where it is implemented.
 */
/** One build configuration the analyzer evaluates: what `GOOS`, `GOARCH`, cgo and tags select. */
export interface GoProfile {
    readonly goos: string;
    readonly goarch: string;
    readonly cgo: boolean;
    readonly tags: readonly string[];
}
/** `internal/syslist.KnownOS` (Go 1.27). */
export declare const KNOWN_OS: ReadonlySet<string>;
/** `internal/syslist.UnixOS` (Go 1.27): the systems the `unix` tag selects. */
export declare const UNIX_OS: ReadonlySet<string>;
/** `internal/syslist.KnownArch` (Go 1.27). */
export declare const KNOWN_ARCH: ReadonlySet<string>;
export declare const profileName: (p: GoProfile) => string;
/**
 * `go/build.Context.matchTag` for one profile: the gc compiler, release tags `go1.1`…`go1.N`,
 * the OS aliases (android ⇒ linux, illumos ⇒ solaris, ios ⇒ darwin) and `unix`. Tool tags
 * (`goexperiment.*`, `amd64.v2`) are set only when a profile lists them in `tags`.
 */
export declare function matchTag(tag: string, profile: GoProfile, goMinor: number): boolean;
/** `go/build.Context.goodOSArchFile`: the `_GOOS`, `_GOARCH`, `_GOOS_GOARCH` file name rules. */
export declare function goodOSArchFile(name: string, profile: GoProfile, goMinor: number): boolean;
export type Constraint = {
    readonly op: "tag";
    readonly tag: string;
} | {
    readonly op: "not";
    readonly x: Constraint;
} | {
    readonly op: "and" | "or";
    readonly x: Constraint;
    readonly y: Constraint;
};
export declare function evalConstraint(c: Constraint, matches: (tag: string) => boolean): boolean;
export declare class ConstraintError extends Error {
}
/** Parses a `//go:build` expression (`go/build/constraint.parseExpr`), bounded like Go's. */
export declare function parseGoBuildExpr(text: string): Constraint;
/** Parses a `// +build` line's expression (`parsePlusBuildExpr`): invalid terms become `ignore`. */
export declare function parsePlusBuildExpr(text: string): Constraint;
export interface FileHeader {
    /** The `//go:build` expression, when the header has one. */
    readonly goBuild?: string;
    /** `// +build` expressions in the header (each line is ANDed); unused when `goBuild` is set. */
    readonly plusBuild: readonly string[];
}
/**
 * `go/build.parseFileHeader`: the leading run of `//` comments and blank lines. A `//go:build`
 * line counts anywhere in it; `// +build` lines only before the last blank line that precedes
 * the first non-comment line. Throws on two `//go:build` lines, as Go does.
 */
export declare function parseFileHeader(content: string): FileHeader;
/** Whether a header's constraints select a profile (`go/build.Context.shouldBuild`). */
export declare function headerMatches(header: FileHeader, matches: (tag: string) => boolean): boolean;
/**
 * Why `path` is not a valid import path (`golang.org/x/mod/module.CheckImportPath`), or
 * `undefined`. Relative (`./x`) and absolute paths are refused: module mode does not allow them.
 */
export declare function importPathProblem(path: string): string | undefined;
/** Decodes a Go interpreted string literal's body (between the quotes); undefined if invalid. */
export declare function decodeInterpreted(body: string): string | undefined;
/** A Go string literal's value: interpreted (`"…"`) or raw (`` `…` ``, carriage returns dropped). */
export declare function decodeStringLiteral(literal: string): string | undefined;
/**
 * `go/build`'s internal-package rule: the directory prefix above the last `internal` element,
 * which an importer's path must be within; undefined when the path has no `internal` element.
 */
export declare function internalParent(path: string): string | undefined;
export declare const hasPathPrefix: (path: string, prefix: string) => boolean;
export declare class ModFileError extends Error {
    readonly line: number;
    constructor(line: number, message: string);
}
interface Statement {
    readonly verb: string;
    readonly args: readonly string[];
    readonly line: number;
    readonly comment: string;
}
/** Tokenizes the `golang.org/x/mod/modfile` syntax into statements, expanding `verb ( … )` blocks. */
export declare function parseStatements(text: string): Statement[];
export interface Replacement {
    readonly path: string;
    /** Only this version is replaced; every version when absent. */
    readonly version?: string;
    /** A directory (relative to the file's directory), or a module path for a remote replacement. */
    readonly target: string;
    readonly targetVersion?: string;
    readonly local: boolean;
    readonly line: number;
}
export interface GoMod {
    readonly module?: string;
    readonly go?: string;
    readonly requires: ReadonlyMap<string, string>;
    readonly replaces: readonly Replacement[];
    /** Directives this analyzer does not know; reported, not fatal. */
    readonly unknown: readonly string[];
}
export interface GoWork {
    readonly go?: string;
    readonly uses: readonly string[];
    readonly replaces: readonly Replacement[];
    readonly unknown: readonly string[];
}
/** `modfile.IsDirectoryPath`: a replacement target that is a file system path. */
export declare const isDirectoryPath: (p: string) => boolean;
/** Parses `go.mod`. Throws `ModFileError` on malformed syntax or a malformed directive. */
export declare function parseGoMod(text: string): GoMod;
/** Parses `go.work`. */
export declare function parseGoWork(text: string): GoWork;
/** `go` directive version as a comparable minor number (`1.21.3` → 21); undefined if absent. */
export declare function goMinor(version: string | undefined): number | undefined;
export interface VendoredModule {
    readonly path: string;
    readonly version: string;
    readonly explicit: boolean;
    readonly packages: readonly string[];
}
/** Parses `vendor/modules.txt` (`# module version [=> …]`, `## explicit…`, package lines). */
export declare function parseModulesTxt(text: string): VendoredModule[];
export {};
