import type { LanguageId } from "../adoption.ts";
import { type ConfigInput } from "../config.ts";
import { type BranchDiscovery, type Detection, type ProposedCommand } from "../onboarding.ts";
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
    /**
     * Start nothing but git: a Rust architecture policy is read through `cargo metadata`, which takes
     * settings from the folder, so it is left to a command of its own.
     */
    onlyGit?: boolean;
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
interface PolicyResult {
    kind: PolicyChoice;
    path: string;
    /** absent: proposed. exists: kept. unsupported: nothing to scaffold. unavailable: no package. */
    state: "absent" | "exists" | "unsupported" | "unavailable";
    written: boolean;
    notes: string[];
    text?: string;
}
export declare const NEEDS_CARGO = "reading a Rust workspace starts cargo, which takes settings from the folder; run it yourself in a repository you trust";
/** Where a remote is, by its host alone: everything else in an address can be a credential or a path. */
export declare const publicUrl: (url: string) => string;
export declare const ANALYZER_FAILED = "the analyzer could not read this repository's files; comforge architecture plan says more";
export declare const JAVASCRIPT_BY_HAND = "a starting policy is made from TypeScript, Go or Rust files; for JavaScript, write the domains by hand (the TypeScript analyzer reads .js files)";
export declare const NOT_IN_GIT = "no source file is in Git yet, and only files in Git are read: git add them, then plan again";
/**
 * Everything `init` would propose, and the exact text it would write, without writing. One
 * computation for `init` and `onboarding plan`, so the two cannot propose different files.
 */
export declare function planInit(rt: Runtime, options: InitOptions): Promise<{
    readonly root: string;
    readonly remote: Remote;
    readonly branch: BranchDiscovery;
    readonly detection: Detection;
    readonly validation: import("../onboarding.ts").ValidationProposal;
    readonly tddProposal: import("../onboarding.ts").TddProposal;
    readonly analyzable: boolean;
    readonly wanted: ("architecture" | "hygiene" | "security")[];
    readonly policies: PolicyResult[];
    readonly notes: string[];
    readonly config: {
        $schema?: string | undefined;
        schema: "comforge-config/v1";
        repository: {
            owner: string;
            name: string;
            baseBranch?: string | undefined;
            remote?: string | undefined;
            apiOrigin?: string | undefined;
            webOrigin?: string | undefined;
        };
        tickets?: {
            pattern?: string | undefined;
            branchPrefix?: string | undefined;
        } | undefined;
        checkout?: {
            parent?: string | undefined;
            provision?: string[][] | undefined;
        } | undefined;
        validation: {
            commands: {
                name: string;
                run: string[];
                requires?: {
                    programs?: string[] | undefined;
                    values?: string[] | undefined;
                    network?: boolean | undefined;
                    browser?: boolean | undefined;
                } | undefined;
                defer?: "owner" | undefined;
            }[];
            timeoutSeconds?: number | undefined;
        };
        evidence?: {
            reportDir?: string | undefined;
        } | undefined;
        commits?: {
            trailer?: string | null | undefined;
        } | undefined;
        specification?: {
            required?: boolean | undefined;
            digestScheme: string;
            markerNamespace: string;
            publisherName: string;
            publishToolName: string;
        } | null | undefined;
        completion?: {
            scheme: string;
            markerNamespace: string;
            runner: {
                id: string;
                label: string;
            };
            publishCommand?: string | undefined;
        } | null | undefined;
        context?: {
            manifest: string;
        } | null | undefined;
        state?: {
            writeLedgerDirectory?: string | undefined;
            legacy?: {
                directory: string;
                format: "agent-lifecycle/v1";
            } | null | undefined;
        } | undefined;
        lifecycle?: {
            remotePreflight?: boolean | undefined;
            phaseRequiresCleanParent?: boolean | undefined;
        } | undefined;
        verification?: {
            snapshot?: boolean | undefined;
            unavailableExitStatuses?: number[] | undefined;
            summary?: {
                path: string;
                maxBytes?: number | undefined;
            } | null | undefined;
            optional?: {
                name: string;
                run: string[];
                requires?: {
                    programs?: string[] | undefined;
                    values?: string[] | undefined;
                    network?: boolean | undefined;
                    browser?: boolean | undefined;
                } | undefined;
            }[] | undefined;
            security?: {
                policy?: string | undefined;
            } | undefined;
            engine?: {
                enabled?: boolean | undefined;
                id?: "blood" | undefined;
                mode?: "advisory" | undefined;
                limits?: {
                    timeoutMs?: number | undefined;
                    maxStates?: number | undefined;
                    maxInputBytes?: number | undefined;
                    maxOutputBytes?: number | undefined;
                    maxMemoryMiB?: number | undefined;
                } | undefined;
            } | undefined;
        } | undefined;
        publication?: {
            checks?: {
                name: string;
                run: string[];
                requires?: {
                    programs?: string[] | undefined;
                    values?: string[] | undefined;
                    network?: boolean | undefined;
                    browser?: boolean | undefined;
                } | undefined;
            }[] | undefined;
            bodyCommand?: string[] | null | undefined;
            marker?: boolean | undefined;
            draftFirst?: boolean | undefined;
            linkMarkerNamespace?: string | undefined;
            reportPullRequestReason?: string | null | undefined;
        } | undefined;
        cleanup?: {
            deleteRemoteBranch?: boolean | undefined;
            deleteLocalBranch?: boolean | undefined;
            fastForwardPrimary?: boolean | undefined;
            after?: {
                name: string;
                run: string[];
                requires?: {
                    programs?: string[] | undefined;
                    values?: string[] | undefined;
                    network?: boolean | undefined;
                    browser?: boolean | undefined;
                } | undefined;
            }[] | undefined;
        } | undefined;
        workflow?: {
            tdd?: {
                mode?: "enforce" | "observe" | "off" | undefined;
                protectTests?: boolean | undefined;
                testPaths?: string[] | undefined;
                supportPaths?: string[] | undefined;
                exemptPaths?: string[] | undefined;
                runner?: {
                    kind: "bun" | "generic" | "go" | "pytest" | "vitest";
                    run: string[];
                    timeoutSeconds?: number | undefined;
                    selectPaths?: string[] | undefined;
                    maxSelected?: number | undefined;
                    trustedFiles?: string[] | undefined;
                } | null | undefined;
            } | undefined;
            tddRecommendation?: {
                enabled?: boolean | undefined;
                taskTypes?: string[] | undefined;
                rules?: {
                    id: string;
                    when: {
                        taskTypes?: string[] | undefined;
                        deterministic?: ("no" | "unknown" | "yes")[] | undefined;
                        meaningfulRed?: ("no" | "unknown" | "yes")[] | undefined;
                        mixedScope?: ("no" | "unknown" | "yes")[] | undefined;
                    };
                    recommend: "enforce" | "observe" | "off";
                }[] | undefined;
                fallback?: "enforce" | "observe" | "off" | undefined;
            } | undefined;
        } | undefined;
        review?: {
            reviewScheme: string;
            markerNamespace: string;
            publisherName: string;
            publishToolName: string;
            trustedAuthors?: string[] | undefined;
        } | null | undefined;
        discussion?: {
            scheme: string;
            markerNamespace: string;
            publisherName: string;
            publishToolName: string;
        } | null | undefined;
        artifacts?: {
            readable?: string[] | undefined;
        } | undefined;
        security?: {
            capabilities?: ("artifacts:write" | "branches:delete" | "issues:comment" | "issues:create" | "issues:update" | "pulls:assign" | "pulls:create" | "pulls:ready" | "pulls:update")[] | undefined;
            authorization?: {
                mode: "owner-grant";
                grantScheme: string;
                trustedKeys: {
                    keyId: string;
                    publicKeyPem: string;
                    label: string;
                }[];
                revokedGrants?: string[] | undefined;
            } | {
                mode: "operator";
            } | null | undefined;
            ledgerNamespace?: string | undefined;
            markerNamespace?: string | undefined;
            credentials?: {
                source: "env";
                variable: string;
            } | {
                source: "gh";
            } | undefined;
            delivery?: {
                assignee?: string | null | undefined;
            } | undefined;
        } | undefined;
    };
    readonly text: string;
    readonly file: string;
    readonly currentText: string | null;
    readonly current: Record<string, unknown> | null;
    readonly state: "absent" | "different" | "unchanged";
    readonly merge: {
        merged: Record<string, unknown>;
        changes: ConfigChange[];
    } | null;
    readonly additions: ConfigChange[];
    /** What `--write` leaves in comforge.config.json; null when it writes nothing there. */
    readonly writes: string | null;
}>;
export declare function init(rt: Runtime, options: InitOptions): Promise<CommandResult>;
export {};
