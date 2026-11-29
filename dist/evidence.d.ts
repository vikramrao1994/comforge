import { z } from "zod";
import { type IssueType } from "./completion.ts";
/**
 * Evidence contracts: what was observed about a candidate, the report skeleton rendered
 * from it, and the manifest that binds a report and its artifacts to one commit.
 *
 * Pure: no I/O, no environment, no clock. A caller reads files or git blobs, hashes them
 * and passes the results in; this module only validates, renders and compares. Nothing here
 * approves anything: a verified manifest says the bytes are the ones that were hashed, not
 * that the report is right.
 */
export declare const OBSERVATIONS_SCHEMA = "comforge-observations/v1";
export declare const MANIFEST_SCHEMA = "comforge-evidence-manifest/v2";
/** Every state a gate can be in; a gate with no record is `NOT_RUN`, never assumed passed. */
export declare const OBSERVED_GATE_STATUSES: readonly ["PASS", "FAIL", "UNAVAILABLE", "SKIPPED", "NOT_RUN"];
export type ObservedGateStatus = (typeof OBSERVED_GATE_STATUSES)[number];
export declare const CHANGE_KINDS: readonly ["added", "modified", "deleted", "renamed", "other"];
export declare const OBSERVATION_LIMITS: {
    readonly changedFiles: 2000;
    readonly commands: 50;
    readonly gates: 50;
};
export declare const ObservationsSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-observations/v1">;
    repository: z.ZodString;
    ticket: z.ZodString;
    initiative: z.ZodString;
    issueNumber: z.ZodNullable<z.ZodNumber>;
    specification: z.ZodObject<{
        digest: z.ZodNullable<z.ZodString>;
        digestVerified: z.ZodNullable<z.ZodBoolean>;
    }, z.core.$strict>;
    base: z.ZodObject<{
        commit: z.ZodString;
    }, z.core.$strict>;
    candidate: z.ZodObject<{
        commit: z.ZodString;
        tree: z.ZodString;
    }, z.core.$strict>;
    changed: z.ZodObject<{
        files: z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            change: z.ZodEnum<{
                added: "added";
                deleted: "deleted";
                modified: "modified";
                other: "other";
                renamed: "renamed";
            }>;
            additions: z.ZodNullable<z.ZodNumber>;
            deletions: z.ZodNullable<z.ZodNumber>;
        }, z.core.$strict>>;
        count: z.ZodNumber;
        additions: z.ZodNumber;
        deletions: z.ZodNumber;
        truncated: z.ZodBoolean;
    }, z.core.$strict>;
    validation: z.ZodNullable<z.ZodObject<{
        status: z.ZodEnum<{
            FAIL: "FAIL";
            PASS: "PASS";
            UNAVAILABLE: "UNAVAILABLE";
        }>;
        at: z.ZodString;
        snapshot: z.ZodBoolean;
        policy: z.ZodEnum<{
            configuration: "configuration";
            host: "host";
        }>;
        commands: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            exitStatus: z.ZodNullable<z.ZodNumber>;
            timedOut: z.ZodBoolean;
            durationMs: z.ZodNumber;
        }, z.core.$strict>>;
        summary: z.ZodNullable<z.ZodObject<{
            path: z.ZodString;
            sha256: z.ZodString;
            bytes: z.ZodNumber;
        }, z.core.$strict>>;
        reason: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>>;
    gates: z.ZodArray<z.ZodObject<{
        gate: z.ZodString;
        status: z.ZodEnum<{
            FAIL: "FAIL";
            NOT_RUN: "NOT_RUN";
            PASS: "PASS";
            SKIPPED: "SKIPPED";
            UNAVAILABLE: "UNAVAILABLE";
        }>;
        detail: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>>;
    generatedBy: z.ZodObject<{
        tool: z.ZodString;
        version: z.ZodString;
    }, z.core.$strict>;
}, z.core.$strict>;
export type Observations = z.infer<typeof ObservationsSchema>;
/** SHA-256 of the scheme line and the canonical JSON: the identity of one set of facts. */
export declare function observationsDigest(observations: Observations): string;
/** One gate per validation command, from the recorded exit status; nothing is inferred. */
export declare function gatesFromValidation(validation: Observations["validation"]): Observations["gates"];
declare const REGION_NAMES: readonly ["provenance", "gates", "changed", "not-passed"];
export type ReportRegion = (typeof REGION_NAMES)[number];
/** The line a narrative section holds until its author replaces it. */
export declare const NARRATIVE_PLACEHOLDER = "> Not written yet. Replace this line with the author's text.";
/** The narrative headings a report of this type must fill, in order. */
export declare function narrativeSections(type: IssueType): {
    key: string;
    title: string;
}[];
/**
 * The report skeleton: machine-filled regions rendered from the observations, and one
 * placeholder per narrative section the issue type requires. The author writes the
 * narrative and the judgement; every fact between `comforge:observed` markers is the
 * observations', and `checkReport` refuses a region that no longer says what they say.
 */
export declare function renderReportSkeleton(observations: Observations, options: {
    type: IssueType;
    title: string;
}): string;
/**
 * Re-renders the machine-filled regions of an existing report from new observations and
 * leaves every other byte alone, so regenerating after another verification keeps the
 * author's narrative. Returns null when a region is missing: the caller then refuses, it
 * never guesses where a region belongs.
 */
export declare function refreshReportRegions(markdown: string, observations: Observations): string | null;
export type ReportProblem = {
    problem: "region-missing";
    region: ReportRegion;
} | {
    problem: "region-edited";
    region: ReportRegion;
} | {
    problem: "region-stale";
    region: ReportRegion;
    digest: string;
} | {
    problem: "section-missing";
    section: string;
} | {
    problem: "section-not-written";
    section: string;
};
/**
 * Compares a report with the observations it claims to be generated from. Machine-filled
 * regions must be present, carry the observations' digest and match their rendering byte for
 * byte; every required narrative section must exist and no longer be the placeholder.
 * Narrative content itself is never judged.
 */
export declare function checkReport(markdown: string, observations: Observations, options: {
    type: IssueType;
}): ReportProblem[];
declare const Entry: z.ZodObject<{
    path: z.ZodString;
    bytes: z.ZodNumber;
    sha256: z.ZodString;
}, z.core.$strict>;
export type ManifestEntry = z.infer<typeof Entry>;
/**
 * Binds a report and its artifacts to the candidate they are about. `candidate` is the
 * observed commit (the code); the report and this manifest are committed after it, and that
 * later commit is recorded by git, never inside the manifest, so nothing is self-referential.
 * A verifier names the commit whose blobs it compares with these entries. Every path is
 * relative to the repository root.
 */
export declare const ManifestSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-evidence-manifest/v2">;
    subject: z.ZodObject<{
        ticket: z.ZodString;
        phase: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
    candidate: z.ZodString;
    reportType: z.ZodNullable<z.ZodEnum<{
        architecture: "architecture";
        architecture_audit: "architecture_audit";
        audit: "audit";
        bug_fix: "bug_fix";
        experiment: "experiment";
        implementation: "implementation";
        investigation: "investigation";
        refactor: "refactor";
        security_audit: "security_audit";
    }>>;
    report: z.ZodObject<{
        path: z.ZodString;
        bytes: z.ZodNumber;
        sha256: z.ZodString;
    }, z.core.$strict>;
    artifacts: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        bytes: z.ZodNumber;
        sha256: z.ZodString;
    }, z.core.$strict>>;
    observations: z.ZodNullable<z.ZodObject<{
        path: z.ZodString;
        digest: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type EvidenceManifest = z.infer<typeof ManifestSchema>;
export type ReadManifest = {
    supported: true;
    version: 2;
    manifest: EvidenceManifest;
} | {
    supported: true;
    version: 1;
    ticket: string;
    report: ManifestEntry;
    /** Paths relative to the manifest's own directory. */
    artifacts: ManifestEntry[];
    /** Keys this reader does not interpret; reported, never trusted and never rewritten. */
    unrecognised: string[];
} | {
    supported: false;
    reason: "not-an-object" | "unknown-version" | "malformed";
};
/** Reads either manifest shape. An unreadable or unknown shape is reported, never guessed. */
export declare function readManifest(value: unknown): ReadManifest;
export type ManifestProblem = {
    path: string;
    problem: "missing" | "bytes-mismatch" | "sha256-mismatch";
};
/**
 * Compares manifest entries with what the caller found at the same paths: `null` for a path
 * that does not exist there, else its size and SHA-256. The caller decides where "there"
 * is (the blobs of `manifest.commit`, or the working tree for a currentness check).
 */
export declare function verifyManifest(expected: readonly ManifestEntry[], found: ReadonlyMap<string, {
    bytes: number;
    sha256: string;
} | null>): ManifestProblem[];
/** Entries in path order, so a manifest of the same files is the same bytes. */
export declare function buildManifest(input: {
    ticket: string;
    phase: string | null;
    candidate: string;
    reportType: IssueType | null;
    report: ManifestEntry;
    artifacts: readonly ManifestEntry[];
    observations: {
        path: string;
        digest: string;
    } | null;
}): EvidenceManifest;
/** The manifest file's bytes: sorted keys, two-space indent, one trailing newline. */
export declare function serializeManifest(manifest: EvidenceManifest): string;
export {};
