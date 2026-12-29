import type { GraphFacts, PolicyFacts } from "./graph.ts";
export interface GeneratedCase {
    readonly id: string;
    readonly graph: GraphFacts & {
        readonly schema: string;
    };
    readonly policy: PolicyFacts & {
        readonly schema: string;
    };
}
/** Every second case is of several languages. */
export declare function generateCase(seed: number, index: number): GeneratedCase;
