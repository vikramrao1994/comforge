import type { RunnerKind } from "./policy.ts";
export type TestOutcome = "passed" | "failed" | "errored" | "skipped";
/** Why a test did not pass: an assertion, the code under test missing, or another error. */
export type FailureClass = "assertion" | "missing" | "error";
export interface TestCase {
    id: string;
    outcome: TestOutcome;
    failure?: FailureClass;
}
/** A test file or package that failed to load or build, so none of its tests executed. */
export interface SuiteFailure {
    where: string;
    failure: FailureClass;
}
export interface RunReport {
    structured: boolean;
    tests: TestCase[];
    /** Files or packages that did not load or build, each classified (never their text). */
    suiteFailures: SuiteFailure[];
    /** Problems with the run as a whole: malformed or missing output, limits exceeded. */
    problems: string[];
}
export declare const MAX_REPORT_BYTES: number;
/** Classifies a failure from its type and (bounded) message; the text itself is not kept. */
export declare function classifyFailure(kind: "failure" | "error", text: string): FailureClass;
/** Parses a runner's output into normalized results. `root` makes absolute file names relative. */
export declare function parseReport(kind: RunnerKind, input: {
    stdout: string;
    stderr?: string;
    report: string | null;
    root: string;
}): RunReport;
/**
 * A bounded JUnit reader: tags, attributes and the text of failure/error elements. CDATA,
 * comments, processing instructions and doctypes are skipped; anything it cannot read is a
 * problem, never a guess.
 */
export declare function parseJUnit(xml: string, root: string): RunReport;
/**
 * Bun's JUnit report leaves out a test file that failed to load (and is not written at all when
 * no file loaded), so its console output is read for those: each is a `<file>:` heading followed
 * by "Unhandled error between tests". The summary's error count must match what was found.
 */
export declare function parseBun(report: string | null, console: string, root: string): RunReport;
export declare function parseVitestJson(text: string, root: string): RunReport;
export declare function parseGoTestJson(stdout: string, _root: string): RunReport;
