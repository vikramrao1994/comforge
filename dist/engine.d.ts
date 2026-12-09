/**
 * What both engines share: file selection, the archive predicate, staged scoping, analyzer runs,
 * coverage handling, and the exception ledger.
 */
import type { z } from "zod";
import { type Analyzer, type AnalyzerId, type AnalyzerOptions } from "./analyzers.ts";
import type { AnalyzerCoverage, Finding, Mode, Severity } from "./contracts.ts";
import { type DependencyGraph } from "./graph.ts";
import type { CoverageSchema, FilesSchema } from "./policy.ts";
import type { Repository, StagedChange } from "./repository.ts";
export type AnalyzerLoader = (id: AnalyzerId, options: AnalyzerOptions[AnalyzerId]) => Promise<Analyzer>;
export type FilesPolicy = z.infer<typeof FilesSchema>;
export type CoveragePolicy = z.infer<typeof CoverageSchema>;
/** The leading literal segments of a glob — the directory a walk must start from. */
export declare function staticPrefix(glob: string): string;
/** Walk roots for a set of globs, with roots nested inside another root removed. */
export declare function walkRoots(globs: readonly string[]): string[];
export interface EngineContext {
    readonly repo: Repository;
    readonly mode: Mode;
    readonly files: FilesPolicy;
    /** Staged changes in `check`; empty otherwise. */
    readonly staged: readonly StagedChange[];
}
/** File extensions the configured analyzers parse; `undefined` when none is configured. */
export declare function configuredExtensions(analyzers: Partial<AnalyzerOptions>): string[] | undefined;
/**
 * Whether a path is metadata a configured analyzer resolves through (go.mod, go.sum, go.work,
 * go.work.sum, vendor/modules.txt for Go), so a staged change to it is relevant even outside every
 * domain root: it can change what every import resolves to.
 */
export declare function isAnalyzerMetadata(path: string, analyzers: Partial<AnalyzerOptions>): boolean;
/** The files a complete graph must list: `files` narrowed to the configured analyzers' extensions. */
export declare function expectedGraphFiles(files: readonly string[], analyzers: Partial<AnalyzerOptions>): string[] | undefined;
export declare function isArchived(ctx: Pick<EngineContext, "files">, path: string): boolean;
/** Files matching `globs` in the working tree (archive directories skipped), sorted. */
export declare function selectFiles(ctx: EngineContext, globs: readonly string[]): string[];
/** Staged, not-deleted paths matching `globs` and not archived. */
export declare function stagedFiles(ctx: EngineContext, globs: readonly string[]): string[];
/** `check`: staged files matching; otherwise every matching file in the tree. Archived files excluded. */
export declare function scopedFiles(ctx: EngineContext, globs: readonly string[]): string[];
/** Records which reasoned exceptions matched, so unused ones can be reported. */
export declare class ExceptionLedger {
    private readonly declared;
    private readonly used;
    declare(rule: string, index: number, describe: string): void;
    use(rule: string, index: number): void;
    /** Only meaningful when every file was in scope (`validate`). */
    unusedFindings(): Finding[];
}
/** Runs the configured analyzers over `files`; an unavailable analyzer is recorded, not fatal. */
export declare function runAnalyzers(repo: Repository, analyzers: Partial<AnalyzerOptions>, files: readonly string[], request: {
    literalPrefixes?: readonly string[];
    annotations?: boolean;
}, load?: AnalyzerLoader): Promise<DependencyGraph>;
export interface CoverageOutcome {
    readonly findings: Finding[];
    readonly reasons: string[];
    readonly coverage: AnalyzerCoverage[];
    /** Acknowledged globs that matched no gap (report them in `validate`, like unused exceptions). */
    readonly unusedAcknowledgements: string[];
}
/**
 * Applies the policy's coverage requirements: a required analyzer that is unavailable, or a
 * coverage gap configured as `incomplete`, makes the run incomplete; `warn`/`error` turn each gap
 * into a finding. A clean result therefore always means complete facts.
 */
export declare function evaluateCoverage(graph: DependencyGraph, policy: CoveragePolicy, configured: readonly string[], inScope?: (path: string) => boolean): CoverageOutcome;
export declare function unusedAcknowledgementFindings(globs: readonly string[]): Finding[];
export declare function finding(rule: {
    id: string;
    type: string;
    severity: Severity;
    remediation?: string;
}, fields: {
    path?: string;
    line?: number;
    code?: string;
    message: string;
}): Finding;
