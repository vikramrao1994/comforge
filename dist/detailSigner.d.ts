import path from "node:path";
/**
 * Issue #181 (9): the dispatcher's intervention-detail signing key, read from the operator's
 * file. Refused, never used, when it is not a regular file of this user's alone, is a link, lies
 * inside a Git work tree or a checkout an agent writes, is not an Ed25519 private key, or is one
 * of the owner's signing keys (separate authorities stay separate). The key never leaves this
 * process. A refusal never falls back to sending details unsigned: the caller sends none.
 */
export type DetailSignerProblem = "unreadable" | "not-a-file" | "link" | "permissions" | "not-owner" | "inside-checkout" | "not-ed25519" | "owner-key"
/** Revision R2: the owner's keys could not be read, so the separation cannot be shown. */
 | "owner-keys-unavailable";
/**
 * Revision R1: whether `child` is `root` or lies beneath it, by path components (canonical paths
 * expected). `..local/key.pem` beneath a root is inside it; `../x` and another drive are not.
 */
export declare function within(root: string, child: string, p?: Pick<typeof path, "relative" | "isAbsolute" | "sep">): boolean;
export declare function loadDetailSigner(file: string, options: {
    /** Checkouts an agent writes: the primary ones and every governed worktree known. */
    forbiddenRoots: readonly string[];
    /**
     * The owner's signing keys (PEM) from every source authorization reads; `null` when one of
     * them could not be read (revision R2: refused, never assumed empty).
     */
    ownerKeys: readonly string[] | null;
}): {
    ok: true;
    privateKeyPem: string;
    keyId: string;
} | {
    ok: false;
    problem: DetailSignerProblem;
};
