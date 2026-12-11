import type { LanguageId } from "../adoption.ts";
import { type ConfigInput } from "../config.ts";
import { type BranchDiscovery, type ProposedCommand } from "../onboarding.ts";
import { type Runtime } from "../runtime.ts";
import type { TddMode } from "../tdd/policy.ts";
import type { CommandResult } from "./lifecycle.ts";
import { type ValidationLoader } from "./validation.ts";
/**
 * `comforge init`: detects a repository's conventions and proposes the smallest configuration
 * that works. It previews by default; `--write` writes `comforge.config.json` when it does not
 * exist, and on a rerun adds only what is missing from it: a value the owner set is never changed
 * (`--force` is the owner's explicit consent to replace the file). With `--policies` it also
 * proposes editable architecture, hygiene and security policies, written only where none exists.
 * It never writes a credential, a permission, a hook or a GitHub setting, never runs a script it
 * finds, and changes nothing on a rerun with the same inputs.
 *
 * Anything it cannot detect is written so that it fails closed: an unknown test command becomes a
 * validation command that fails with an instruction, so nothing is published unvalidated until
 * someone configures it. Anything ambiguous is reported, not guessed.
 */
export declare const POLICY_CHOICES: readonly ["architecture", "hygiene", "security"];
export type PolicyChoice = (typeof POLICY_CHOICES)[number];
export declare const INIT_LANGUAGES: readonly LanguageId[];
export interface InitOptions {
    write: boolean;
    force: boolean;
    governed?: boolean;
    /** The base branch, when the owner names it (offline, or the remote is empty). */
    baseBranch?: string;
    /** Languages for a repository that has no files yet. */
    languages?: readonly LanguageId[];
    /** Policy scaffolds: `recommended` is all three. */
    policies?: readonly PolicyChoice[] | "recommended";
    /** Do not ask the remote for its default branch. */
    offline?: boolean;
    /**
     * The owner's explicit opt-in to `workflow.tdd` with this repository default (`off` configures
     * the runner and leaves each task to opt in with `start --tdd`). Omitted, nothing is written.
     */
    tdd?: TddMode;
    /** Tests: how @comforge/validation is loaded. */
    validationLoader?: ValidationLoader;
}
interface Remote {
    name: string | null;
    url: string;
    repository: {
        owner: string;
        name: string;
    } | null;
}
/** How a validation command runs the comforge CLI in this repository. */
export declare function comforgeCommand(root: string, args: readonly string[], analyzers?: readonly ("go" | "typescript" | "rust")[]): string[];
export declare function proposedConfig(remote: Remote, branch: BranchDiscovery, commands: readonly ProposedCommand[], provision: readonly (readonly string[])[], reportDir: string, security: boolean): ConfigInput;
/**
 * `--governed`: the specification, completion and (when its manifest exists) context sections a
 * governed lifecycle needs, with valid defaults derived from the repository name. Capabilities and
 * authorization are owner decisions: they are listed, never written.
 */
export declare function governedSections(repository: Remote["repository"], root: string): Partial<ConfigInput>;
export declare const OWNER_DECISIONS: string[];
export interface ConfigChange {
    /** JSON pointer into the configuration. */
    readonly path: string;
    /**
     * add: missing, written by --write. keep: the owner's value differs and is kept. suggest: a
     * proposed validation command --write does not add (review it and add it by hand).
     */
    readonly kind: "add" | "keep" | "suggest";
    readonly current?: unknown;
    readonly proposed?: unknown;
}
/**
 * The owner's configuration with only the missing keys added. Values the owner set win; the
 * owner's validation commands are never extended (a proposed one is a suggestion).
 */
export declare function mergeConfig(current: Record<string, unknown>, proposed: Record<string, unknown>, pointer?: string, changes?: ConfigChange[]): {
    merged: Record<string, unknown>;
    changes: ConfigChange[];
};
export declare function init(rt: Runtime, options: InitOptions): Promise<CommandResult>;
export {};
