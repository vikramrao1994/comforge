import type { ComforgeConfig } from "../config.ts";
import { type CommandContext } from "../context.ts";
import { type InitiativeRecord } from "../state.ts";
import { type TddMode } from "../tdd/policy.ts";
/** A command's result; `exit` overrides the default 0 for a result that is not an error (e.g. verify FAIL). */
export interface CommandResult {
    result: Record<string, unknown>;
    exit?: number;
}
export declare function start(ctx: CommandContext, options: {
    id: string;
    issue?: number;
    expectDigest?: string;
    provision?: boolean;
    /** Starts a cleaned initiative again as its next attempt, keeping every earlier one. */
    reopen?: boolean;
    /** Per-task TDD opt-in: may raise the trusted workflow.tdd.mode, never lower it. */
    tdd?: TddMode;
}): Promise<CommandResult>;
export declare const credentialVariables: (config: ComforgeConfig) => string[];
export declare function verifiedSpecification(ctx: CommandContext, trusted: ComforgeConfig, ticket: string, options: {
    issue?: number;
    expectDigest?: string;
}, parent: InitiativeRecord | null, keep?: boolean): Promise<{
    issueNumber: number;
    digest: string;
} | null>;
/**
 * Brings an existing pull request under the lifecycle in place: a new initiative whose branch is
 * the pull request's own, bound to its exact head (`--expect-head`), its repository, its base and
 * the current verified specification. Prospective only: the commits up to the adopted head are
 * recorded as made outside the lifecycle, and only later verification, evidence and delivery are
 * governed. The dry run (the default) writes nothing; `--execute` writes local state and an
 * isolated checkout, and no GitHub write at all. The pull request, its title and its branch are
 * kept: delivery updates that pull request; cleanup never deletes the branch.
 */
export declare function adopt(ctx: CommandContext, options: {
    id: string;
    issue?: number;
    expectDigest?: string;
    pr: number;
    expectHead: string;
    provision?: boolean;
    execute: boolean;
}): Promise<CommandResult>;
/** The adoption as reported: the boundary, without the kept description text. */
export declare function summarizeAdoption(record: InitiativeRecord): {
    pullRequest: number;
    url: string;
    headRef: string;
    adoptedHead: string;
    mergeBase: string;
    ungovernedCommits: number;
    actor: string | null;
    at: string;
    governedFrom: string;
} | null;
/** The local initiative that adopted pull request `pr` on `headRef`, if any. */
export declare function adoptedInitiative(ctx: CommandContext, pr: number, headRef: string): Promise<string | undefined>;
export declare function revise(ctx: CommandContext, options: {
    pr: number;
    reviewedHead?: string;
    provision?: boolean;
}): Promise<CommandResult>;
export declare function stageOf(record: InitiativeRecord): string;
export declare function status(ctx: CommandContext, options: {
    id?: string;
}): Promise<CommandResult>;
export declare const BRIEF_SCHEMA = "comforge-brief/v1";
/** Sections `brief` leaves out unless named in `expand`; each is one `status` call away. */
export declare const BRIEF_EXPANSIONS: readonly ["validation", "delivery", "provisioning", "specification"];
export type BriefExpansion = (typeof BRIEF_EXPANSIONS)[number];
/**
 * The resume essentials of one initiative in one read: where it is, what its checkout holds,
 * whether the recorded validation, publication and completion are of the current head, what
 * blocks the next lifecycle step and which step that is. Everything comes from the local
 * record, the trusted configuration and local git; nothing is written, and nothing is fetched
 * unless `specification` is expanded: then the published specification is read from GitHub and
 * returned only when its digest still matches the one the initiative started from.
 *
 * Progress is what the branch's commit subjects report (their authors' words, untrusted), and
 * whether each requirement is done stays `unknown`: a commit or a passing validation never
 * proves a requirement. The specification is the authority; compare it with the code.
 *
 * It decides nothing: `verify` and `deliver` run their own checks again on every call, so a
 * blocker missed or misreported here can never let a write through. History (every validation,
 * publication and operation) stays in `status`; `omitted` counts what was left out.
 *
 * `known`: the digest of a brief the caller already holds. When the current brief has the same
 * digest, only `{unchanged: true, digest}` comes back. The digest covers every field, so any
 * change to the record, the checkout's head or its cleanliness yields the full brief again.
 */
export declare function brief(ctx: CommandContext, options: {
    id: string;
    expand?: readonly BriefExpansion[];
    known?: string;
}): Promise<CommandResult>;
export declare function verify(ctx: CommandContext, options: {
    id: string;
    commit?: string;
    with?: string[];
    keep?: boolean;
    /** Accepting policy-change findings: the owner's grant (owner-grant mode). */
    grant?: string;
    /** Accepting policy-change findings: why the change is safe (always required). */
    reason?: string;
    /**
     * 0.25.0 (issue #178 revision), for an embedder such as the dispatcher: the exact environment
     * the validation commands get, in place of this process's own (credential variables are still
     * removed). Absent: this process's environment, as before.
     */
    environment?: Readonly<Record<string, string>>;
    /** Values masked in what verification keeps and returns (its reason, note and summary). */
    redact?: readonly string[];
    /**
     * Issue #206: checks deferred to the owner, by name; each must be declared `defer: "owner"`
     * in the trusted configuration. They are not run; a result that would pass is UNAVAILABLE.
     */
    defer?: readonly string[];
}): Promise<CommandResult>;
/**
 * R8: after a merge, the initiative's local and (optionally) remote leftovers, resumable.
 *
 * Proof first: the pull request is merged, its head is the published commit (or that commit
 * brought up to date with the base by clean merges only, named in the result as `accepted`; see
 * `acceptBaseUpdates`), and the merge reached the base branch (its merge commit, or for a fast-forward the head, is an ancestor of
 * the fetched base). The checkout must be this initiative's isolated clone (under the
 * checkout parent, a repository root), clean, without stashes or extra worktrees, and every
 * local branch in it must be published or on the base. No write of the initiative may be
 * unresolved: its identities are kept in the write ledger either way.
 *
 * Steps run in order and each is journalled when done, so an interrupted cleanup resumes
 * where it stopped. Remote branch deletion needs `branches:delete` and an authorization, and
 * uses a lease on the published commit (a moved branch is never deleted). Nothing restores a
 * removed checkout; a deleted branch can be pushed again from the published commit the
 * journal records.
 */
/**
 * cli 0.24.0 (issue #175 revision, R4): records that an initiative's pull request was observed
 * merged, verified on its own: it is the initiative's last publication, merged on the provider at
 * exactly the published commit, and the merge (or that commit) is on the base. Nothing a cleanup
 * also requires (completion, isolated clone, resolved writes, other pull requests) is needed, and
 * nothing is removed. Recorded once; a repeat is a no-op. Embedder only (never a flag).
 */
export declare function observeMerge(ctx: CommandContext, options: {
    initiative: string;
    pullRequest: number;
    mergedHead: string;
}): Promise<{
    recorded: boolean;
    mergeCommit: string | null;
}>;
export declare function cleanup(ctx: CommandContext, options: {
    target: string;
    execute: boolean;
    allowMissingCompletion?: boolean;
    grantFile?: string;
    /**
     * Embedder only (cli 0.24.0, never a flag): the step ids it approved. A pending step outside
     * them is refused before any step runs, so what runs is what was approved.
     */
    allowSteps?: readonly string[];
    /** Embedder only (cli 0.24.0): the initiative the pull request must resolve to. */
    expectInitiative?: string;
}): Promise<CommandResult>;
