import { z } from "zod";
export declare const BASELINE_SCHEMA = "comforge-security-baseline/v1";
declare const Entry: z.ZodObject<{
    id: z.ZodString;
    rule: z.ZodString;
    code: z.ZodString;
    path: z.ZodOptional<z.ZodString>;
    reason: z.ZodString;
    expires: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type BaselineEntry = z.infer<typeof Entry>;
export interface Baseline {
    readonly entries: readonly BaselineEntry[];
    readonly digest: string;
}
export declare class BaselineError extends Error {
    readonly issues: readonly string[];
    constructor(message: string, issues: readonly string[]);
}
export declare function parseBaseline(text: string, path: string): Baseline;
export declare const isExpired: (entry: BaselineEntry, today: string) => boolean;
/** Entries in `after` that are not in `before`, or whose reason or expiry changed. */
export declare function baselineDelta(before: Baseline | undefined, after: Baseline | undefined): {
    added: BaselineEntry[];
    changed: BaselineEntry[];
};
/** A proposed baseline: the given findings, keeping existing entries' reasons and expiry. */
export declare function proposeBaseline(findings: readonly {
    id: string;
    rule: string;
    code: string;
    path?: string;
}[], existing: Baseline | undefined, reason: string | undefined): {
    schema: typeof BASELINE_SCHEMA;
    entries: Record<string, string>[];
};
export {};
