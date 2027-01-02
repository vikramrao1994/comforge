import { type ComforgeConfig } from "./config.ts";
import { type Runtime } from "./runtime.ts";
export interface Repository {
    /** The primary checkout's top-level directory. */
    root: string;
    /** The Git common directory (shared by every clone's state lookups from this checkout). */
    commonDir: string;
}
export declare function locateRepository(rt: Runtime, cwd?: string): Repository;
/**
 * The local Git setting an isolated checkout carries back to the primary checkout that created
 * it. Lifecycle state and the write ledger live in the primary's Git directory, so a command run
 * in the checkout finds neither; this lets it say where to run instead of only "not found". It is
 * a pointer for the message, never a place state is read from: one state store, one ledger.
 */
export declare const PRIMARY_CHECKOUT_KEY = "comforge.primaryCheckout";
/** The primary checkout this repository was created from by `start`/`revise`, or null. */
export declare function primaryCheckoutOf(rt: Runtime, root: string): string | null;
/** "No local state" for an initiative, naming the primary checkout when this is a clone of one. */
export declare function noLocalState(rt: Runtime, root: string, id: string, hint: string): never;
export declare const sha256: (text: string) => string;
/**
 * Whether a configuration was read from a commit the CLI chose, not from the working tree. A credential
 * goes to the API origin a configuration names, so a GitHub client opens for no other.
 */
export declare const isEstablished: (config: ComforgeConfig) => boolean;
/** For an embedding host that holds the trusted configuration itself (it never reads one from a checkout). */
export declare const establish: (config: ComforgeConfig) => ComforgeConfig;
/** The trusted configuration: the committed file at `revision`, never the working tree. */
export declare function trustedConfigAt(rt: Runtime, root: string, revision: string): {
    config: ComforgeConfig;
    digest: string;
};
/**
 * Refuses publication of a candidate whose working configuration changes a trusted section:
 * repository text cannot grant itself a target, capability, credential, validation or
 * namespace. Returns the candidate's own configuration for its untrusted settings.
 */
export declare function requireTrustedUnchanged(trusted: ComforgeConfig, checkout: string): ComforgeConfig;
export interface Initiative {
    /** `TICKET` or `TICKET.phase`. */
    id: string;
    ticket: string;
    phase: string | null;
    branch: string;
}
export declare function parseInitiative(id: string, config: ComforgeConfig): Initiative;
/** The initiative a branch belongs to, or null for any other branch. */
export declare function initiativeFromBranch(branch: string, config: ComforgeConfig): Initiative | null;
export declare function checkoutParent(config: ComforgeConfig, root: string): string;
export declare const checkoutDir: (config: ComforgeConfig, root: string, initiative: Initiative) => string;
/** Fetches `<remote>/<baseBranch>` into the primary and returns its commit. */
export declare function fetchBase(rt: Runtime, root: string, config: ComforgeConfig): string;
/**
 * The trusted base and its configuration. The working configuration only names where the base
 * is (remote and branch); the configuration committed there must name the same place, so an edit
 * of the working file cannot point the CLI at another branch's policy (review authors, readable
 * artifacts, capabilities). Every command that reads trusted policy goes through here.
 */
export declare function trustedBase(rt: Runtime, root: string, working: ComforgeConfig): {
    base: string;
    config: ComforgeConfig;
    digest: string;
};
/** The owner's own word, in the clone's Git configuration, which no commit can set. */
export declare const CONFIRMED_BASE_KEY = "comforge.confirmedBase";
/**
 * Where the trusted base comes from, as last fetched. The base branch's own configuration always agrees
 * with itself, so anybody who can push a branch could make one a base; the default branch of the clone's
 * home remote is what only the owner's review changes.
 *
 * default-branch: it names this base. confirmed: the owner confirmed this base in the clone. differs: it names
 * another, or has no valid configuration. unknown: which branch it is, is not known here.
 */
export type BaseSource = "default-branch" | "confirmed" | "differs" | "unknown";
export declare function baseSource(rt: Runtime, root: string, named: {
    remote: string;
    baseBranch: string;
}): {
    source: BaseSource;
    base: string;
    defaultBranchNames: string | null;
};
/**
 * For a server that has no working configuration to start from. First a base that the owner confirmed in
 * this clone: the one the checkout's commit names, or the only one. Then the one that the home remote's
 * default branch names. Either has to name itself. Null: nothing vouches. `ask`: the remote is asked for its
 * default branch now, as before anything that uses a credential; without an answer nothing vouches.
 */
export declare function establishedBase(rt: Runtime, root: string, options?: {
    ask?: boolean;
}): {
    config: ComforgeConfig;
    ref: string;
} | null;
/**
 * What a clone that does not know its remote's default branch can still read here: `main` of its remote, if
 * that names itself. A guess, good for documents and local state. It is not established: no credential and
 * no authority follows from it. Where the default branch is known, that decides: asked after
 * `establishedBase` had no answer, another command can have learned it in between.
 */
export declare function assumedBase(rt: Runtime, root: string): ComforgeConfig | null;
/** What the owner confirmed and the default branch, carried into a checkout made from this clone. */
export declare function carryBase(rt: Runtime, from: string, to: string, remote: string): void;
export declare const repositorySlug: (config: ComforgeConfig) => string;
