import { type Mode, type Report } from "./contracts.ts";
import { type AnalyzerLoader, type EngineContext } from "./engine.ts";
import { type DependencyGraph } from "./graph.ts";
import type { HygienePolicy, LoadedPolicy } from "./policy.ts";
import type { Repository } from "./repository.ts";
export type PlanClassification = "KEEP" | "SAFE_DELETE_CANDIDATE" | "REVIEW_REQUIRED";
export interface PlanEntry {
    readonly path: string;
    readonly classification: PlanClassification;
    readonly reason: string;
}
/** Read-only inventory: what is protected, referenced, duplicated, or needs a human decision. */
export declare function classifyForPlan(ctx: EngineContext, policy: HygienePolicy): PlanEntry[];
export interface HygieneRunOptions {
    readonly repo: Repository;
    readonly loaded: LoadedPolicy<HygienePolicy>;
    readonly mode: Mode;
    /** A precomputed graph (e.g. `--graph`); otherwise analyzers run when a rule needs one. */
    readonly graph?: DependencyGraph;
    /** Overrides how analyzers are loaded (tests, or a host that provides its own). */
    readonly loadAnalyzer?: AnalyzerLoader;
    /**
     * A trusted, immutable retained-base commit (40-hex) for `reference-integrity` archives with a
     * durable anchor, supplied by a host that resolved its protected base branch itself. It wins
     * over the policy's remote-tracking ref; it never makes a `"head"` anchor durable.
     */
    readonly retainedBase?: string;
}
export declare function runHygiene(options: HygieneRunOptions): Promise<Report>;
