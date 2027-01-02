export interface Matches {
    matched: ReadonlySet<string>;
    stopped: string[];
}
export declare function matchWithin(patterns: readonly string[], text: string): Matches;
