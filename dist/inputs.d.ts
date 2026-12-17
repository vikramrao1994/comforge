import { z } from "zod";
import { type Candidate, type Reason } from "./model.ts";
/**
 * Verified artifact handoff: the files an owner's authorization names as inputs of one job, read
 * by the supervisor (never by the agent, which holds no GitHub credential), verified byte for
 * byte against what the owner authorized, and staged as a read-only directory the agent reads as
 * untrusted data.
 *
 * Nothing here fetches a URL or extracts an archive. The bytes come only through the tracker's
 * optional `artifact` read (in the CLI: `@comforge/artifacts`' verified `get`, which refuses an
 * untrusted, revoked, expired or altered artifact), and are hashed again here: the port is not
 * trusted for integrity either.
 */
export declare const INPUTS_SCHEMA: "comforge-dispatch-inputs/v1";
export declare const INPUT_SET_SCHEMA: "comforge-dispatch-input-set/v1";
/** At most this many inputs per authorization. */
export declare const MAX_INPUT_FILES = 16;
/** Per file and in all. GitHub's own native attachments stop at 25 MB for files, 10 MB for images. */
export declare const MAX_INPUT_FILE_BYTES: number;
export declare const MAX_INPUT_TOTAL_BYTES: number;
/**
 * A single, portable file name: what is written to disk, so no separator, no traversal, no
 * leading dot or dash, no control or shell-special character, and not a name a desktop or a shell
 * would run. Checked here, at authorization, and again where it becomes a path.
 */
export declare const InputFilename: z.ZodString;
/**
 * The only types an input may have: documents, data and images an agent reads. Anything else
 * (a script, a program, an archive, an installer, a page with active content, a name without an
 * extension) is refused, whatever the manifest says: never promoted to something that runs.
 */
export declare const INPUT_EXTENSIONS: Readonly<Record<string, "text" | "image" | "document">>;
/** Why a name is unsafe, or null when it is one safe file name. */
export declare function safeInputName(name: string): string | null;
/**
 * Whether what the artifact exchange sniffed from the bytes (`presentation`) agrees with the
 * extension: an image is an image, a text file is text. A disagreement is a disguise.
 */
export declare function presentationMatches(filename: string, presentation: "image" | "text" | "download" | undefined): boolean;
export declare const InputSchema: z.ZodObject<{
    id: z.ZodString;
    sha256: z.ZodString;
    bytes: z.ZodNumber;
    filename: z.ZodString;
    purpose: z.ZodEnum<{
        input: "input";
        reference: "reference";
    }>;
    on: z.ZodObject<{
        kind: z.ZodEnum<{
            issue: "issue";
            "pull-request": "pull-request";
        }>;
        number: z.ZodNumber;
    }, z.core.$strict>;
    required: z.ZodBoolean;
}, z.core.$strict>;
export type AuthorizedInput = z.infer<typeof InputSchema>;
export declare const InputSetSchema: z.ZodArray<z.ZodObject<{
    id: z.ZodString;
    sha256: z.ZodString;
    bytes: z.ZodNumber;
    filename: z.ZodString;
    purpose: z.ZodEnum<{
        input: "input";
        reference: "reference";
    }>;
    on: z.ZodObject<{
        kind: z.ZodEnum<{
            issue: "issue";
            "pull-request": "pull-request";
        }>;
        number: z.ZodNumber;
    }, z.core.$strict>;
    required: z.ZodBoolean;
}, z.core.$strict>>;
export type AuthorizedInputSet = z.infer<typeof InputSetSchema>;
/**
 * The canonical digest of an input set: what a host shows an owner, and what a job's events
 * carry. Independent of order.
 */
export declare function inputSetDigest(inputs: readonly AuthorizedInput[]): string;
/** Every input names this job's own thread: its specification issue, or its revised pull request. */
export declare function inputsBelongTo(inputs: readonly AuthorizedInput[], c: Candidate): boolean;
/**
 * The authorized input for a managed artifact, from its manifest (as `comforge artifacts list`
 * or `@comforge/artifacts`' `list` reports it): what a host puts in an authorization's `inputs`.
 * Refuses a manifest whose name or purpose an input cannot have.
 */
export declare function inputFromManifest(manifest: {
    id: string;
    filename: string;
    bytes: number;
    sha256: string;
    purpose: string;
    association: {
        kind: "issue" | "pull-request";
        number: number;
    };
}, options: {
    required: boolean;
}): AuthorizedInput;
/** What a tracker's verified artifact read returns (the CLI's: `@comforge/artifacts`). */
export interface ArtifactFacts {
    id: string;
    filename: string;
    mime: string;
    bytes: number;
    sha256: string;
    purpose: string;
    repository: string;
    association: {
        kind: "issue" | "pull-request";
        number: number;
    };
    expiresAt: string | null;
    /** Optional: what the bytes are, as the exchange sniffed them (never the publisher's claim). */
    presentation?: "image" | "text" | "download";
}
export type ArtifactRead = {
    status: "ok";
    manifest: ArtifactFacts;
    bytes: Uint8Array;
} | {
    status: "missing" | "revoked" | "expired" | "untrusted" | "integrity" | "unavailable";
};
export interface ArtifactRequest {
    target: {
        kind: "issue" | "pull-request";
        number: number;
    };
    id: string;
    maxBytes: number;
}
export declare function containsCredential(bytes: Uint8Array): boolean;
export interface StagedInput {
    id: string;
    filename: string;
    /** Relative to the manifest's directory; null for an optional input that was not staged. */
    path: string | null;
    bytes: number;
    sha256: string;
    mime: string | null;
    purpose: AuthorizedInput["purpose"];
    required: boolean;
    source: AuthorizedInput["on"];
    status: "staged" | "missing";
    problem?: ArtifactRead["status"];
}
export type StageResult = {
    ok: true;
    directory: string | null;
    manifest: string | null;
    inputs: StagedInput[];
    digest: string | null;
} | {
    ok: false;
    reason: Reason;
    detail: Record<string, string | number>;
};
/** Files the dispatcher writes for one launch, besides the staged inputs. */
export declare const DISPATCH_INPUT_FILES: string[];
/**
 * Removes the staged input directories (and any half-staged one) under `parent`, and with
 * `all` also the other files the dispatcher wrote there. Never follows a link, never throws:
 * what it could not remove is counted, for the job's diagnostics.
 */
export declare function clearStagedInputs(parent: string, options?: {
    all?: boolean;
}): {
    removed: number;
    failed: number;
};
/**
 * Reads, verifies and stages the inputs of one attempt into `<parent>/inputs-<label>`, atomically:
 * everything is written into a private staging directory, made read-only, then renamed into
 * place. Any earlier staging under `parent` is removed first, so an attempt never sees another
 * attempt's (or another job's) files, and a crash leaves nothing that a later attempt could take
 * for its own.
 *
 * Mode bits are not isolation: an agent running as the same operating-system user can change
 * them back. What keeps other users' and other repositories' data away is the deployment
 * (`isolation.deployment`), not this directory.
 */
export declare function stageInputs(options: {
    parent: string | null;
    label: string;
    jobId: string;
    candidate: Candidate;
    authorizationId: string;
    inputs: readonly AuthorizedInput[] | undefined;
    read: ((request: ArtifactRequest) => Promise<ArtifactRead>) | undefined;
    now: string;
}): Promise<StageResult>;
