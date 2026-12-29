/** What each scope asks: the models, and the bounds in which each is walked to its end. */
import type { Bounds, ModelId, Scope } from "./contracts.ts";
export interface Question {
    readonly model: ModelId;
    readonly bounds: Bounds;
    /** What a proof within these bounds says, and what it leaves open. */
    readonly says: string;
}
/** What a proof about a graph says of each rule that was asked. A rule that is not there is not claimed. */
export declare const GRAPH_SAYS: Readonly<Record<string, string>>;
export declare const graphSays: (asked: readonly string[]) => string;
export declare const QUESTIONS: Readonly<Record<Scope, readonly Question[]>>;
