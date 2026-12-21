import type { Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * `comforge consumer <verify|readback|update>`: how a repository that installs Comforge
 * packages from npm proves that what it installed is exactly what was released.
 *
 * - `verify` (offline, for CI): every package in the consumer's lock record is installed at
 *   its recorded version, once, as a real directory, with exactly the recorded files; the
 *   lockfile resolves it from the registry with the recorded integrity; the direct ones are
 *   exact dependencies and the transitive ones are not declared.
 * - `readback <package> <version>` (network, read-only): the registry tarball is compared file
 *   by file with the public Git release at its tag, and its SLSA provenance must bind the
 *   tarball to that repository, publish workflow, tag and commit (unless the consumer's policy
 *   names a first-release exception for that exact version).
 * - `update <package@version>... [--rollback] [--execute]`: reads every target back BEFORE
 *   installing anything, installs, reads back every transitive package whose version moved,
 *   refuses nested copies, runs the consumer's own tests, and writes the lock record; on any
 *   failure it restores the manifest, the lockfile and the record and reinstalls them. It
 *   never commits, pushes or opens a pull request.
 *
 * The verifier is always the CLI that is already installed and was itself verified when it
 * was adopted: a candidate release never supplies the code that verifies it.
 */
export declare const CONSUMER_ACTIONS: readonly ["verify", "readback", "update"];
export type ConsumerAction = (typeof CONSUMER_ACTIONS)[number];
export declare const CONSUMER_POLICY_FILE = "comforge.consumer.json";
export declare const CONSUMER_POLICY_SCHEMA = "comforge-consumer/v1";
export declare const CONSUMER_LOCK_SCHEMA = "comforge-consumer-lock/v1";
/** Each package's release identity in the Comforge repository (tag prefix, publish workflow). */
export declare const RELEASE_IDENTITY: Readonly<Record<string, {
    tagPrefix: string;
    workflow: string;
    branch: string;
}>>;
export interface ConsumerPolicy {
    schema: typeof CONSUMER_POLICY_SCHEMA;
    releaseRepository: string;
    record: string;
    lockfile: "bun.lock" | "package-lock.json";
    install: {
        frozen: string[];
        update: string[];
    };
    packages: Record<string, {
        direct: boolean;
    }>;
    /** Exact versions published without provenance (a first release), each with its reason. */
    provenanceExceptions: {
        package: string;
        version: string;
        reason: string;
    }[];
    /** The consumer's own integration tests, run against a fresh install by `update`. */
    tests: string[][];
}
export interface LockEntry {
    version: string;
    integrity: string;
    gitRelease: {
        repository: string;
        tag: string;
        commit: string;
        releaseRecordSha256: string;
    };
    provenance: "verified" | {
        exception: string;
    };
    files: Record<string, string>;
}
export interface ConsumerLock {
    schema: typeof CONSUMER_LOCK_SCHEMA;
    packages: Record<string, LockEntry>;
}
export declare function readPolicy(root: string): ConsumerPolicy;
export declare function readLock(root: string, policy: ConsumerPolicy): ConsumerLock;
/** Every installed copy of each named package anywhere under node_modules. */
export declare function installedCopies(root: string, names: string[]): Record<string, {
    dir: string;
    version: string;
}[]>;
/** The lockfile's resolved version and integrity for a top-level package. */
export declare function lockfileEntry(root: string, lockfile: ConsumerPolicy["lockfile"], name: string): {
    version: string;
    integrity: string;
    source: string;
} | null;
export declare function verifyConsumer(root: string): {
    pass: boolean;
    checks: {
        package: string;
        check: string;
        pass: boolean;
        detail?: string;
    }[];
};
/** Reads one published version back against its public release; returns the lock entry. */
export declare function readbackPackage(rt: Runtime, policy: ConsumerPolicy, name: string, version: string, 
/** Tests only: a local clone URL for the release repository. Never a flag or an environment variable. */
internal?: {
    releaseUrl?: string;
}): Promise<{
    entry: LockEntry;
    checks: {
        check: string;
        pass: boolean;
        detail: string;
    }[];
}>;
export declare function provenanceStatement(attestations: unknown): Record<string, unknown> | null;
export declare function checkProvenance(statement: Record<string, unknown>, o: {
    name: string;
    version: string;
    integrity: string;
    repository: string;
    tag: string;
    commit: string;
}): string[];
export declare function parseTargets(values: string[]): {
    name: string;
    version: string;
}[];
/** Issue #206 R2: where an update stopped, as a closed set. */
export type UpdatePhase = "manifest" | "install" | "resolution" | "readback" | "verify" | "tests" | "unexpected";
/** A command's words with the value of any sensitive-looking flag, and secret shapes, redacted. */
export declare function redactArgv(argv: readonly string[]): string[];
export declare function updateConsumer(rt: Runtime, root: string, o: {
    targets: {
        name: string;
        version: string;
    }[];
    rollback: boolean;
    execute: boolean;
}, 
/** Tests only: see readbackPackage. */
internal?: {
    releaseUrl?: string;
}): Promise<Record<string, unknown>>;
export declare function consumer(rt: Runtime, root: string, o: {
    action: ConsumerAction;
    positional: string[];
    rollback: boolean;
    execute: boolean;
    write: boolean;
}): Promise<CommandResult>;
