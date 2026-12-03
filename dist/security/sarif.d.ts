export interface SarifResult {
    readonly tool: string;
    readonly ruleId: string;
    readonly level: "none" | "note" | "warning" | "error";
    readonly message: string;
    readonly path?: string;
    readonly line?: number;
}
export interface ParsedSarif {
    readonly tools: {
        readonly name: string;
        readonly version?: string;
    }[];
    readonly results: SarifResult[];
    /** Results past the bound; a truncated report is never complete. */
    readonly truncated: number;
    /** Locations that did not resolve to a contained project-relative path. */
    readonly outsideRoot: number;
}
export declare class SarifError extends Error {
}
/**
 * Normalizes a SARIF artifact URI to a project-relative path. `roots` are absolute directories
 * the scanner was pointed at (their prefix is removed). Anything else outside is `undefined`.
 */
export declare function normalizeUri(uri: string, roots: readonly string[]): string | undefined;
export declare function parseSarif(text: string, roots?: readonly string[]): ParsedSarif;
