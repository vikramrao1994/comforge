import type { ScannerConfig, ScannerName } from "./policy.ts";
import { type ParsedSarif } from "./sarif.ts";
/** Files a change could use to configure a scanner; never passed to one. */
export declare const SCANNER_CONFIG_FILES: string[];
export interface Adapter {
    readonly name: ScannerName;
    readonly versionArgs: readonly string[];
    /** Files of a state this scanner reads. */
    relevant(path: string): boolean;
    args(dir: string, config: ScannerConfig): string[];
    /** Exit statuses that mean "ran and reported" (findings or not). */
    readonly okExits: readonly number[];
    /** Exit statuses that mean "nothing to scan" (treated as an empty report). */
    readonly emptyExits: readonly number[];
    /** Whether a result is an error-severity finding. */
    isError(level: string): boolean;
    /**
     * The identity subject of a result. No line number where the message identifies the result;
     * gitleaks redacts the value, so its subject needs `locator` (a digest of the matched line, or
     * the line number), or a second secret of the same rule in the same file would share the first
     * one's identity and pass as existing.
     */
    subject(ruleId: string, message: string, locator: string): string;
}
export declare const ADAPTERS: Record<ScannerName, Adapter>;
export interface ProcessResult {
    readonly status: number | null;
    readonly stdout: string;
    readonly timedOut: boolean;
    readonly error?: string;
}
export type ProcessRunner = (binary: string, args: readonly string[], options: {
    timeoutMs: number;
    cwd: string;
}) => ProcessResult;
export declare const defaultProcessRunner: ProcessRunner;
/**
 * Finds `name` on PATH: absolute entries only, an executable regular file, and never inside
 * `repositoryRoot` (resolved through links).
 */
export declare function resolveBinary(name: string, repositoryRoot: string, pathEnv?: string): {
    path: string;
} | {
    refused: string;
} | undefined;
export interface ScannerRun {
    readonly name: ScannerName;
    readonly status: "complete" | "unavailable" | "failed" | "not-applicable";
    readonly version?: string;
    readonly reason?: string;
    readonly report?: ParsedSarif;
    readonly files: number;
}
export interface ScannerHost {
    readonly run: ProcessRunner;
    readonly resolve: (name: string) => {
        path: string;
    } | {
        refused: string;
    } | undefined;
    /** Where private copies are written; the OS temporary directory by default. */
    readonly tempRoot?: string;
}
/** Writes `files` into a fresh private directory, runs the scanner, removes the directory. */
export declare function runScanner(adapter: Adapter, config: ScannerConfig, files: ReadonlyMap<string, string>, host: ScannerHost): ScannerRun;
