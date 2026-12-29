/**
 * Two engines, one graph. The TypeScript engine and the oracle are asked the same thing and their
 * answers compared on what both can say: which file imports which domain without leave, which files are
 * in a circle, and whether the facts sufficed. A disagreement is reported, never resolved: it does not
 * say which of the two is wrong.
 */
import type { VerificationReport } from "./contracts.ts";
import type { GraphFacts, PolicyFacts } from "./graph.ts";
/** The parts of `comforge-validation-report/v1` that are compared. */
export interface EngineReport {
    readonly outcome: string;
    readonly findings: readonly {
        readonly type: string;
        readonly severity?: string | undefined;
        readonly path?: string | undefined;
        readonly message: string;
    }[];
}
export interface Disagreement {
    readonly about: "import" | "circle" | "coverage" | "reading";
    readonly only: "typescript" | "oracle";
    readonly what: string;
}
export type Comparison = {
    readonly result: "agree";
    readonly imports: number;
    readonly circles: number;
} | {
    readonly result: "disagree";
    readonly disagreements: readonly Disagreement[];
} | {
    readonly result: "not-comparable";
    readonly why: string;
};
export declare function compareReports(engine: EngineReport, oracle: VerificationReport): Comparison;
export interface Case {
    readonly graph: GraphFacts;
    readonly policy: PolicyFacts;
}
/**
 * The smallest graph found that still disagrees: edges are taken away in halves, then quarters, down
 * to one at a time, then the files that no edge needs. The same case always shrinks to the same one.
 */
export declare function shrinkCase<C extends Case>(start: C, disagrees: (c: C) => Promise<boolean>, maxTries?: number): Promise<{
    readonly smallest: C;
    readonly tries: number;
}>;
