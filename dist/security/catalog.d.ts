/**
 * What each rule type and finding code means, for `comforge security explain`. Static text: the
 * explanation of a code never depends on repository content.
 */
export interface CodeExplanation {
    readonly code: string;
    readonly meaning: string;
    readonly remediation: string;
}
export interface TypeExplanation {
    readonly type: string;
    readonly summary: string;
    readonly reads: string;
    readonly modes: string;
    readonly limits: string;
    readonly codes: readonly CodeExplanation[];
}
export declare const CATALOG: readonly TypeExplanation[];
/** Explains a rule type, a `type/code` pair, or a bare code (every type that has it). */
export declare function explain(query: string): TypeExplanation[];
