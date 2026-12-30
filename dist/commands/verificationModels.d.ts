import type * as Verification from "@comforge/verification";
import type { ComforgeConfig } from "../config.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * `comforge verification` for the models that a repository brings itself (`comforge.models.json`).
 *
 * The repository describes its models, and the owner's file outside every repository says which program may
 * answer for them. The command line can name the models that must be proved: one that a candidate took out
 * of the file is then missed, not forgotten.
 */
export declare const RUN_SCHEMA = "comforge-model-run/v1";
/** The committed files by path, and whether the commit has exactly these bytes at one. */
export interface CommitFiles {
    readonly paths: readonly string[];
    holds(file: string, bytes: Uint8Array): boolean;
}
export interface ModelCommand {
    readonly v: typeof Verification;
    readonly root: string;
    readonly head: string;
    readonly config: ComforgeConfig;
    /** Null when Git cannot say. */
    readonly commit: () => CommitFiles | null;
    /** The configuration as it was read, which names the repository. */
    readonly configFile: {
        readonly name: string;
        readonly bytes: Uint8Array;
    };
    readonly enginesFile?: string;
    readonly engine?: (options: Verification.ModelEngineOptions) => Verification.ModelEngine;
    readonly signal?: AbortSignal;
}
/** What can be asked here, and which engine would answer. Nothing is started. */
export declare function listModels(c: ModelCommand): CommandResult;
export declare function checkModels(c: ModelCommand, only: readonly string[] | null): Promise<CommandResult>;
/** Builds the engine of this repository's models, and says what the owner may register. */
export declare function buildModels(c: ModelCommand, o: {
    archive: string;
    out: string;
    engine?: string;
}): CommandResult;
/** Human rendering; `--json` prints the result itself. */
export declare function renderModels(result: Record<string, unknown>): string;
