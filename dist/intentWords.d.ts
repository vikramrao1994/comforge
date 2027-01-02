export declare const WORD_CLASSES: readonly ["history", "handover", "review", "navigation", "implementation", "delivery", "onboarding", "assurance", "none"];
export type WordClass = (typeof WORD_CLASSES)[number];
/** `rules`: how many cues and patterns of each class matched, from `intent.ts`. */
export declare function wordFeatures(task: string, rules: Readonly<Record<string, number>>): readonly string[];
export declare const ZERO: number;
export declare const packWeights: (steps: readonly number[]) => string;
export interface Table {
    readonly weights: ReadonlyMap<string, readonly number[]>;
    readonly bias: readonly number[];
    readonly scale: number;
}
/** A line is a feature's weights, one character for each class, and the feature itself. */
export declare function readTable(packed: string, bias: readonly number[], scale: number): Table;
export interface Ranked {
    id: WordClass;
    /** Its share of the whole, 0 to 1: a margin to compare, not a probability to rely on. */
    share: number;
}
/** Every class, the likeliest first, and the words that spoke most for it. */
export declare function rankByWords(task: string, rules: Readonly<Record<string, number>>, table?: Table): {
    ranked: Ranked[];
    words: string[];
};
