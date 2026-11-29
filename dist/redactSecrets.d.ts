/**
 * Deterministic secret-value redaction, applied to the raw document text before
 * anything is parsed, persisted, indexed or returned. Parsing works on the redacted
 * text, so the title, verdict, sections, FTS rows and the parser fallback can never
 * see an unredacted value.
 *
 * Values only: an environment variable NAME (`SERVICE_TOKEN_SECRET`) is
 * documentation and stays. Placeholders (`$VAR`, `<token>`, `YOUR_…`, `…`) stay.
 *
 * Defence in depth, not proof: pattern matching cannot recognise every secret a
 * prose document might contain.
 */
export interface RedactionResult {
    text: string;
    count: number;
    kinds: string[];
}
export declare function redactSecrets(input: string): RedactionResult;
