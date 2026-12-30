/**
 * A second opinion about a model: a plain walk, breadth first, over one that was written again in
 * TypeScript from the model's description. When it and the engine agree, a fault would have to be in both.
 * It is for a test, and slower than an engine.
 */
export interface ReferenceModel<S> {
    readonly start: readonly S[];
    /** What can happen next. States are compared by their JSON. */
    next(state: S): readonly {
        readonly action: string;
        readonly state: S;
    }[];
    /** The invariant that a state breaks, or null. */
    broken(state: S): string | null;
}
export interface ReferenceResult {
    readonly outcome: "proved" | "counterexample" | "inconclusive";
    readonly property: string | null;
    readonly states: number;
    readonly transitions: number;
    /** The actions of a shortest way to the fault. */
    readonly steps: readonly string[];
}
export declare function walkReference<S>(model: ReferenceModel<S>, maxStates?: number): ReferenceResult;
