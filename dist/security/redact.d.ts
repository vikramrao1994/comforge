export declare const SECRET_KINDS: readonly string[];
export interface SecretMatch {
    readonly kind: string;
    /** 1-based line of the match start. */
    readonly line: number;
    /**
     * Identity of the match without the value. For fixed-format tokens (high entropy) a sha256
     * prefix of the value, so a moved token keeps its identity; for low-entropy forms (a password
     * in a URL, an assignment, a header) a digest of the line with the value blanked out, because
     * an unsalted digest of a short password could be reversed by guessing.
     */
    readonly digest: string;
}
/** Matches read per file; more makes the caller's coverage incomplete. */
export declare const MAX_SECRET_MATCHES = 1000;
export declare function detectSecrets(text: string, max?: number): SecretMatch[];
/** Replaces every signature match with `[REDACTED:<kind>]`. */
export declare function redactText(input: string): string;
/** Redacts, then bounds a value for a report (control characters escaped). */
/**
 * Masks values a signature cannot recognise but whose position says they are credentials: URL
 * userinfo, sensitive query parameters, and the value after a sensitive command-line flag or
 * `KEY=` assignment. Applied to everything a report quotes (evidence, subjects, messages).
 */
export declare function maskCredentials(value: string): string;
/** Escapes characters that could forge or hide terminal output (for paths and quoted text). */
export declare function printable(value: string): string;
export declare function safeValue(value: string, max?: number): string;
