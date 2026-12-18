/**
 * One state directory per repository on this account (issue #175, AUTH-07).
 *
 * Within one state directory, any number of dispatcher processes agree through the ledger's
 * compare-and-swap (claims, leases, spent nonces). Two state directories for one repository do
 * not: each keeps its own nonce ledger, so one owner-signed grant could be spent in both and the
 * same work launched twice. This registry, one file per repository id in a directory private to
 * the account, refuses the second state directory before it records or runs anything.
 *
 * What it does not do, and the guide says so: it cannot see another operating-system account or
 * another machine. A deployment with more than one of those per repository is unsupported, and
 * nothing here claims exactly-once execution across them.
 */
export declare const OWNER_SCHEMA = "comforge-dispatch-owner/v1";
export interface FencedRepository {
    repository: string;
    repositoryId: number;
}
export interface FenceConflict extends FencedRepository {
    /** The state directory that holds the repository; null when its entry cannot be read. */
    owner: string | null;
}
/**
 * Claims each repository for `stateDirectory`, or reports which another directory holds. A claim
 * is an exclusive create, so two first claims cannot both win. Claiming what this directory
 * already holds changes nothing.
 */
export declare function fenceRepositories(input: {
    registry: string;
    stateDirectory: string;
    repositories: readonly FencedRepository[];
    now?: () => string;
}): {
    ok: boolean;
    conflicts: FenceConflict[];
};
/** Gives up what `stateDirectory` holds; another directory's entries are left as they are. */
export declare function releaseRepositories(input: {
    registry: string;
    stateDirectory: string;
    repositories: readonly FencedRepository[];
}): {
    released: number[];
};
