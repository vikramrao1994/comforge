import type * as Verification from "@comforge/verification";
import { type Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * `comforge verification`: what an optional, experimental model checker finds out about models of
 * Comforge and about this repository's dependency graph.
 *
 * Advisory: it approves nothing and changes no other command. It is off until the configuration
 * enables it, and it starts only an engine that the owner named, by path and digest, in a file outside
 * every repository. The command line names what is checked, never the configuration: a changed
 * configuration cannot take a check away from an owner's gate. Whatever is not a proof is no success.
 */
export declare const VERIFICATION_ACTIONS: readonly ["doctor", "check", "compare"];
export declare const VERIFICATION_SCOPES: readonly ["graph", "policy", "dispatcher", "all"];
export declare const RUN_SCHEMA = "comforge-verification-run/v1";
export interface VerificationLoader {
    resolve(specifier: string): string;
    load(specifier: string): Promise<unknown>;
}
export declare function loadVerification(loader?: VerificationLoader): Promise<typeof Verification>;
export interface VerificationOptions {
    action: (typeof VERIFICATION_ACTIONS)[number];
    scope?: string;
    seed?: string;
    cases?: string;
    /** For an embedder and tests: the package, the engine and its settings. */
    loader?: VerificationLoader;
    engine?: (options: Verification.EngineOptions) => Verification.VerificationEngine;
    settingsFile?: string;
    signal?: AbortSignal;
}
/** The engine has a process group of its own, so what ends this process must end it too. */
export declare function verification(rt: Runtime, o: VerificationOptions): Promise<CommandResult>;
/** Human rendering; `--json` prints the result itself. */
export declare function renderVerification(result: Record<string, unknown>): string;
