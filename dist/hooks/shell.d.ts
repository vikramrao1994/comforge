/**
 * A bounded, quote-aware splitter for one shell command line, for classification only. It never
 * evaluates, expands or runs anything: it finds the simple commands a line contains (across `;`,
 * `&&`, `||`, `|`, `&`, newlines, subshells, `$(…)`, backticks and process substitution), their
 * words with quotes removed, their redirection targets and their here-document bodies.
 *
 * It is not a shell. Variables, aliases, functions, globbing, brace expansion and scripts in files
 * are not resolved; a word that needed expansion keeps its raw `$` form so the caller can treat
 * it as opaque. Anything the splitter cannot follow (an unterminated quote or substitution, too
 * deep a nesting, too many commands) sets `incomplete` rather than guessing.
 */
export interface SimpleCommand {
    /** Words with quotes and escapes removed. A word that contains an expansion keeps its `$`. */
    words: string[];
    /** Whether a word was built from an unquoted or double-quoted `$`/backtick expansion. */
    expanded: boolean[];
    /** Targets of `>`, `>>`, `>|`, `&>` and `<>` redirections. */
    writes: string[];
    /** Here-document bodies fed to this command (`<<WORD` … `WORD`). */
    heredocs: string[];
}
export interface ParsedLine {
    commands: SimpleCommand[];
    /** Text from `$(…)`, backticks and `<(…)`, parsed separately by the caller. */
    substitutions: string[];
    incomplete: boolean;
}
export declare const MAX_COMMANDS = 512;
export declare function splitCommandLine(line: string): ParsedLine;
