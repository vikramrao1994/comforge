/**
 * Trust and binding for a dependency graph the engine did not compute itself (`--graph`, or the
 * `graph` option of the engines).
 *
 * A schema-valid graph proves only its shape. It cannot prove its producer parsed every file or
 * kept every edge, and no digest can show that an edge was omitted. So a supplied graph is
 * evidence of a lower class than one the engine computed:
 *
 * - it is checked against what can be checked here — every file the policy needs is listed, each
 *   listed file's content digest matches the working tree, every edge starts at a listed file and
 *   every resolved target exists, and every analyzer it declares ran completely;
 * - even when every check passes, its facts are *diagnostic* unless the policy names its producer
 *   in `graphImport.trustedProducers` — a reviewed decision to trust the channel the graph comes
 *   through (a CI artifact, an internal tool). Trust is never inferred from the graph itself.
 *
 * Every failed check and an untrusted producer become reasons, so the outcome is at best
 * `incomplete` (exit 4). Error findings in a supplied graph still fail the run: a false failure is
 * the safe direction. Facts are read from the working tree, as the analyzers read them; in `check`
 * a staged-but-modified file is judged by its working-tree content.
 */
import type { z } from "zod";
import type { DependencyGraph } from "./graph.ts";
import type { GraphImportSchema } from "./policy.ts";
import { type Repository } from "./repository.ts";
export declare const SELF_PRODUCER = "@comforge/validation";
export type GraphImportPolicy = z.infer<typeof GraphImportSchema>;
export interface SuppliedGraphCheck {
    /** Reasons the graph is not authoritative; empty only for a trusted, bound, complete graph. */
    readonly reasons: string[];
    readonly trusted: boolean;
}
/**
 * Checks a supplied graph against the repository and the policy.
 * `expectedFiles`: the files the policy's analyzers would parse (the completeness baseline), or
 * `undefined` when no configured analyzer defines it.
 */
export declare function checkSuppliedGraph(graph: DependencyGraph, repo: Repository, options: {
    readonly graphImport: GraphImportPolicy;
    readonly policyDigest: string;
    readonly expectedFiles: readonly string[] | undefined;
}): SuppliedGraphCheck;
/** Adds content digests and provenance, so a graph this package produced can be verified later. */
export declare function withProvenance(graph: DependencyGraph, repo: Repository, policyDigest: string, producerVersion: string): DependencyGraph;
