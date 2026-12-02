import { type Mode, type Report } from "./contracts.ts";
import { type AnalyzerLoader, type EngineContext } from "./engine.ts";
import type { DependencyGraph } from "./graph.ts";
import type { ArchitecturePolicy, Domain, LoadedPolicy } from "./policy.ts";
import type { Repository } from "./repository.ts";
/** The domain owning a path: the longest root that is the path itself or a directory above it. */
export declare function domainOf(path: string, domains: readonly Domain[]): Domain | undefined;
export interface ArchitecturePlan {
    readonly matrix: Record<string, Record<string, number>>;
    readonly coupling: {
        domain: string;
        outgoingFiles: number;
        incomingFiles: number;
    }[];
    readonly declaredRelationships: ArchitecturePolicy["declaredRelationships"];
}
export interface ArchitectureRunOptions {
    readonly repo: Repository;
    readonly loaded: LoadedPolicy<ArchitecturePolicy>;
    readonly mode: Mode;
    readonly graph?: DependencyGraph;
    /** Overrides how analyzers are loaded (tests, or a host that provides its own). */
    readonly loadAnalyzer?: AnalyzerLoader;
}
/** Files the analyzers parse: every domain root's files, `sources`, and per-file rule scopes. */
export declare function analysisFiles(base: EngineContext, policy: ArchitecturePolicy): string[];
/**
 * The graph `architecture graph` exports: what the policy's analyzers produce, with content
 * digests and provenance, so the same graph can later be supplied (`--graph`) and verified.
 */
export declare function exportArchitectureGraph(repo: Repository, loaded: LoadedPolicy<ArchitecturePolicy>, load?: AnalyzerLoader): Promise<DependencyGraph>;
/** Builds the graph a policy needs (used by `run` and by `architecture graph`). */
export declare function buildArchitectureGraph(repo: Repository, policy: ArchitecturePolicy, mode: Mode, load?: AnalyzerLoader): Promise<DependencyGraph>;
export declare function runArchitecture(options: ArchitectureRunOptions): Promise<Report>;
