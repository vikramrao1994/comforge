import type { Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * `comforge hygiene` and `comforge architecture`: repository policy checks.
 *
 * The engines live in `@comforge/validation`, an optional package loaded on first use through a
 * specifier no bundler follows, so no other command depends on it. Its parsers (ts-morph,
 * tree-sitter) are optional peers of that package and load only when a policy configures them.
 *
 * Read-only: reports findings and classifications; never deletes, moves, rewrites or fixes a
 * file. Offline: no network, no model, no credentials. The policy file is repository
 * configuration — reviewed like code, never widened to make a check pass.
 */
export declare const HYGIENE_ACTIONS: readonly ["check", "validate", "plan"];
export declare const ARCHITECTURE_ACTIONS: readonly ["check", "validate", "plan", "graph"];
export type ValidationEngine = "hygiene" | "architecture";
interface Report {
    schema: string;
    engine: string;
    mode: string;
    outcome: "pass" | "fail" | "incomplete" | "skipped";
    [key: string]: unknown;
}
interface LoadedPolicy {
    identity: {
        path: string;
        digest: string;
    };
    policy: unknown;
}
interface GitResult {
    status: number | null;
    stdout: string;
}
/** The parts of the optional package used here, typed locally so nothing is imported statically. */
interface ValidationModule {
    DEFAULT_POLICY_PATHS: Record<ValidationEngine, string>;
    PolicyError: new (...args: never[]) => Error & {
        issues: readonly string[];
    };
    GraphError: new (...args: never[]) => Error & {
        issues: readonly string[];
    };
    parseHygienePolicy(text: string, path: string): LoadedPolicy;
    parseArchitecturePolicy(text: string, path: string): LoadedPolicy;
    parseGraph(value: unknown): unknown;
    openRepository(root: string, options: {
        git: (args: readonly string[]) => GitResult;
    }): unknown;
    runHygiene(options: Record<string, unknown>): Promise<Report>;
    runArchitecture(options: Record<string, unknown>): Promise<Report>;
    exportArchitectureGraph(repo: unknown, loaded: LoadedPolicy): Promise<unknown>;
    exitStatus(report: Report): number;
}
/**
 * The @comforge/validation version this CLI is released with (its exact peer dependency): what a
 * repository without a package.json runs through npx. A literal, kept equal by a test.
 */
export declare const VALIDATION_PEER_VERSION = "0.7.0";
/**
 * The optional peers each architecture analyzer loads (ranges as @comforge/validation declares
 * them, kept equal by a test). Only prebuilt grammars are used, so install scripts are never needed.
 */
export declare const ANALYZER_PEERS: Readonly<Record<"go" | "typescript" | "rust", readonly string[]>>;
export interface ValidationLoader {
    /** Resolves the package without running it (throws when it is not installed). */
    resolve(specifier: string): string;
    load(specifier: string): Promise<unknown>;
}
/**
 * Loads the optional package, telling three failures apart: not installed (resolution fails:
 * install advice), installed but failing to load (a missing transitive dependency, an exception
 * while initializing: the cause, never install advice) and installed but incompatible (an export
 * this CLI needs is missing).
 */
export declare function loadValidation(loader?: ValidationLoader): Promise<ValidationModule>;
export interface ValidationOptions {
    engine: ValidationEngine;
    action: string;
    policy?: string;
    graph?: string;
}
export declare function validation(rt: Runtime, o: ValidationOptions): Promise<CommandResult>;
/** Human rendering of a validation report; `--json`/`--agent` print the report itself. */
export declare function renderValidation(command: string, result: Record<string, unknown>): string;
export {};
