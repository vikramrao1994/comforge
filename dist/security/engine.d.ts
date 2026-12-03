import { type BlobReader, type GitRunner, type Repository } from "../repository.ts";
import { type SecurityMode, type SecurityReport } from "./contracts.ts";
import { type ScannerName, type SecurityPolicy } from "./policy.ts";
import { type ScannerHost } from "./scanners.ts";
/** A request the engine cannot evaluate at all (an unknown ref, no policy): not a finding. */
export declare class SecurityInputError extends Error {
    readonly reason: string;
    constructor(reason: string, message: string);
}
export interface SecurityRunOptions {
    readonly repo: Repository;
    readonly mode: SecurityMode;
    /** Git runner for object reads (defaults to the repository's root). */
    readonly git?: GitRunner;
    /** Batched blob reads (defaults to `git cat-file --batch` at the repository's root). */
    readonly blobs?: BlobReader;
    /** `check` only: compare a committed head with this trusted base ref, instead of the index. */
    readonly base?: string;
    /** `check` with `base`: the head ref (default `HEAD`). */
    readonly head?: string;
    readonly policyPath?: string;
    /** `validate` only: policy text supplied by the caller (`--policy FILE`), not read from the tree. */
    readonly policyText?: string;
    /** Without a policy at the trusted base, the outcome is at best `incomplete`. */
    readonly requireTrustedPolicy?: boolean;
    /** A name for the binding (e.g. `owner/name`); defaults to the root directory's name. */
    readonly repository?: string;
    /** Normalized reports from scanners run elsewhere (Semgrep, Trivy, CodeQL…). */
    readonly sarif?: readonly {
        readonly label: string;
        readonly text: string;
    }[];
    /** How optional scanners run; `false` skips them (they are then reported as not run). */
    readonly scanners?: ScannerHost | false;
    /** Today's date (YYYY-MM-DD) for baseline expiry; injectable for determinism. */
    readonly today?: string;
}
export declare function runSecurity(options: SecurityRunOptions): Promise<SecurityReport>;
export type { ScannerName, SecurityPolicy };
