/**
 * Text scanners for documentation and comment references. Deliberately line/regex based: these
 * read prose and comments, where no language parser applies. Each scanner is parameterised by the
 * policy (prefixes, extensions, comment syntax) so no consumer layout is built in.
 */
/**
 * A path reference in prose: preceded by start, whitespace, a backtick, quote or `(`; one of the
 * `prefixes`, then path characters, ending in one of the `extensions`; followed by a delimiter.
 * Prefixes are matched with a trailing `/` (`docs` matches `docs/…`).
 */
export declare function referencePattern(prefixes: readonly string[], extensions: readonly string[]): RegExp;
/** Distinct references in `content`, in order of first appearance; a match containing a space is ignored. */
export declare function findReferences(content: string, pattern: RegExp, ignoreRegions?: readonly RegExp[]): string[];
/** A region regex built from start/end sources: start, anything (lazily), end. */
export declare function regionPattern(start: string, end: string): RegExp;
export interface CommentLine {
    readonly line: number;
    readonly text: string;
}
/**
 * Comment lines of C-family source: `//` lines, `/* … *\/` blocks (and JSX `{/* … *\/}`), and a
 * trailing `//` comment after code when the code before it has balanced quotes (so a URL inside
 * a string is not a comment). Line-oriented by design: it never claims to parse the language.
 */
export declare function cStyleComments(content: string): CommentLine[];
/** Comment lines of `#`-commented source (shell, Python, YAML, TOML). */
export declare function hashComments(content: string): CommentLine[];
/** A file-like reference inside a comment: optional alias/relative prefix, segments, a known extension. */
export declare function fileReferencePattern(extensions: readonly string[], aliasPrefixes: readonly string[]): RegExp;
export declare function fileReferencesIn(text: string, pattern: RegExp): string[];
/**
 * A JSDoc-style metadata block: the first `/** … *\/` containing `marker`, as `field: value` lines.
 * Unknown fields are ignored, so a block may carry more than the policy checks.
 */
export declare function parseMetadataBlock(content: string, marker: string, fields: readonly string[]): Record<string, string> | undefined;
/** The value of `field` in a leading `---` frontmatter block; null when absent or empty. */
export declare function frontmatterField(content: string, field: string): string | null;
