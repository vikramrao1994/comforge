import { type ComforgeConfig } from "./config.ts";
import { type OnboardingReport } from "./diagnostics.ts";
import { type BaseSource } from "./repository.ts";
import { type Runtime } from "./runtime.ts";
export declare const readText: (root: string, rel: string) => string | null;
/** The first part of `rel` that is a symlink, or null. A plan never writes through one. */
export declare function linkIn(root: string, rel: string): string | null;
/** Whether an executable of that name is on PATH, found without starting it. */
export declare function onPath(rt: Runtime, name: string): boolean;
export interface LocalState {
    root: string;
    commonDir: string;
    /** This checkout's own Git directory: a linked worktree has another than its repository. */
    gitDir: string;
    /** The record of an apply is a file of a commit: then it is nobody's record. */
    committedRecord: boolean;
    head: string | null;
    branch: string | null;
    /** Settings of this clone that would make Git start a program; asked for together with `changes`. */
    programs: string[];
    /** Uncommitted changes; null where they were not asked for. */
    changes: number | null;
    working: ComforgeConfig | null;
    configProblem: string | null;
    trusted: ComforgeConfig | null;
    /** `<remote>/<branch>` the working configuration names, and its commit as last fetched. */
    baseRef: string | null;
    baseCommit: string | null;
    baseDigest: string | null;
    /** The working copy names another base than the committed configuration does. */
    baseMoved: boolean;
    /** What the remote's default branch names instead, or null. */
    otherBase: string | null;
    /** Who says that this is the base; see `baseSource`. */
    baseSource: BaseSource | null;
    baseUnknown: boolean;
    /** Files of the setup in this checkout that are not on the base branch as they are here. */
    draft: string[];
    report: OnboardingReport;
    /** present, absent, or unknown: a `gh` login is only asked about by doctor. */
    credential: "present" | "absent" | "unknown";
}
/** There, as a file or anything else, also where it cannot be read, or a file stands where its directory would be. */
export declare const present: (root: string, rel: string) => boolean;
/** Every file at a fixed place that a setup or an orientation reads. */
export declare const READ_FILES: string[];
export declare function readLocalState(given: Runtime, resolvable: (specifier: string) => boolean, 
/**
 * Comparing the working tree lets Git run a filter that the checkout's own settings name, so only
 * `orient`, which an agent runs in its own repository, asks for it; inspecting a folder never does.
 */
options?: {
    changes?: boolean;
}): LocalState;
