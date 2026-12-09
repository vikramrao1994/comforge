import { type Analyzer, type AnalyzerOptions } from "./analyzers.ts";
/** Graph file languages of the module metadata this analyzer reads (not source modules). */
export declare const GO_METADATA_LANGUAGES: readonly ["go-mod", "go-work", "go-vendor"];
/** What the analyzer decided about one requested file; observed by tests and the toolchain oracle. */
export interface GoFileObservation {
    readonly path: string;
    readonly pkg?: string;
    readonly isTest: boolean;
    /** Per declared profile, in order: does the go command build this file? */
    readonly built: readonly boolean[];
}
export declare function createGoAnalyzer(options: AnalyzerOptions["go"], observe?: (file: GoFileObservation) => void): Promise<Analyzer>;
