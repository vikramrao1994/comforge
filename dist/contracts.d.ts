/**
 * The contracts of the optional verification layer.
 *
 * A report says what a model checker found out about a MODEL, within stated bounds. It is evidence:
 * it approves nothing, starts nothing and overrides no validation result. `proved` is reserved for a
 * walk that reached every state of the declared finite space and met the property's subject in it;
 * every limit, missing fact or doubt is something else.
 */
import { z } from "zod";
import { type Containment } from "./containment.ts";
/** This package's version; the release version step rewrites it. */
export declare const VERIFICATION_VERSION = "0.2.0";
export declare const INPUT_SCHEMA = "comforge-verification-input/v1";
export declare const REPORT_SCHEMA = "comforge-verification-report/v1";
/** The version of the JSON exchanged with the engine (engine/src/main.blood). */
export declare const PROTOCOL = 1;
/**
 * The engine this version was written against. `verify` is the upstream library that holds the model
 * checker; engine/package.lock pins the same commit and content.
 */
export declare const ENGINE: {
    readonly id: "blood";
    readonly version: "0.5.0";
    readonly compiler: "0.0.25";
    readonly source: "https://github.com/anomalyco/blood";
    readonly commit: "427981f4d5a53da52eaa1f70b75170bd23c2de46";
    readonly checker: "blake3:aba798d9b2015ce8b0b00bd7c4b261c4eb4dce4e5ebe5681493b44d6226e4b0a";
};
/** Where upstream publishes a compiler that this repository's recipe was checked with. */
export declare const PLATFORMS: readonly ["darwin-arm64", "linux-arm64", "linux-x64"];
export declare const MODEL_IDS: readonly ["graph-policy/v1", "policy-relaxation/v1", "dispatcher-lifecycle/v1", "dispatcher-launch/v1", "dispatcher-completion/v1"];
export type ModelId = (typeof MODEL_IDS)[number];
export declare const SCOPES: readonly ["graph", "policy", "dispatcher"];
export type Scope = (typeof SCOPES)[number];
export declare const LimitsSchema: z.ZodObject<{
    timeoutMs: z.ZodDefault<z.ZodNumber>;
    maxStates: z.ZodDefault<z.ZodNumber>;
    maxInputBytes: z.ZodDefault<z.ZodNumber>;
    maxOutputBytes: z.ZodDefault<z.ZodNumber>;
    maxMemoryMiB: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type Limits = z.infer<typeof LimitsSchema>;
export declare const BoundsSchema: z.ZodObject<{
    candidates: z.ZodNumber;
    jobs: z.ZodNumber;
    workers: z.ZodNumber;
    attempts: z.ZodNumber;
    concurrent: z.ZodNumber;
}, z.core.$strict>;
export type Bounds = z.infer<typeof BoundsSchema>;
export declare const GraphInputSchema: z.ZodObject<{
    domains: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        root: z.ZodString;
        may_import: z.ZodArray<z.ZodString>;
    }, z.core.$strict>>;
    files: z.ZodCustom<string[], string[]>;
    edges: z.ZodCustom<number[], number[]>;
    domain_rule: z.ZodBoolean;
    ignore_kinds: z.ZodArray<z.ZodNumber>;
    exceptions: z.ZodArray<z.ZodObject<{
        from_domain: z.ZodString;
        to_file: z.ZodString;
    }, z.core.$strict>>;
    cycle_rule: z.ZodBoolean;
    cycle_kinds: z.ZodArray<z.ZodNumber>;
    cycle_relations: z.ZodArray<z.ZodNumber>;
    cycle_owned_only: z.ZodBoolean;
    required: z.ZodArray<z.ZodString>;
    configured: z.ZodArray<z.ZodString>;
    analyzers: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        status: z.ZodString;
    }, z.core.$strict>>;
    gaps: z.ZodArray<z.ZodString>;
}, z.core.$strict>;
export type GraphInput = z.infer<typeof GraphInputSchema>;
export declare const InputSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-verification-input/v1">;
    repository: z.ZodString;
    head: z.ZodString;
    model: z.ZodEnum<{
        "dispatcher-completion/v1": "dispatcher-completion/v1";
        "dispatcher-launch/v1": "dispatcher-launch/v1";
        "dispatcher-lifecycle/v1": "dispatcher-lifecycle/v1";
        "graph-policy/v1": "graph-policy/v1";
        "policy-relaxation/v1": "policy-relaxation/v1";
    }>;
    bounds: z.ZodObject<{
        candidates: z.ZodNumber;
        jobs: z.ZodNumber;
        workers: z.ZodNumber;
        attempts: z.ZodNumber;
        concurrent: z.ZodNumber;
    }, z.core.$strict>;
    weaken: z.ZodNumber;
    graph: z.ZodOptional<z.ZodObject<{
        domains: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            root: z.ZodString;
            may_import: z.ZodArray<z.ZodString>;
        }, z.core.$strict>>;
        files: z.ZodCustom<string[], string[]>;
        edges: z.ZodCustom<number[], number[]>;
        domain_rule: z.ZodBoolean;
        ignore_kinds: z.ZodArray<z.ZodNumber>;
        exceptions: z.ZodArray<z.ZodObject<{
            from_domain: z.ZodString;
            to_file: z.ZodString;
        }, z.core.$strict>>;
        cycle_rule: z.ZodBoolean;
        cycle_kinds: z.ZodArray<z.ZodNumber>;
        cycle_relations: z.ZodArray<z.ZodNumber>;
        cycle_owned_only: z.ZodBoolean;
        required: z.ZodArray<z.ZodString>;
        configured: z.ZodArray<z.ZodString>;
        analyzers: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            status: z.ZodString;
        }, z.core.$strict>>;
        gaps: z.ZodArray<z.ZodString>;
    }, z.core.$strict>>;
    policyDigest: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type VerificationInput = z.infer<typeof InputSchema>;
export declare const OUTCOMES: readonly ["proved", "counterexample", "inconclusive", "unsupported", "error"];
export type Outcome = (typeof OUTCOMES)[number];
/** Why a result is not a proof, for a program; `detail` says it in words. */
export declare const REASONS: readonly ["state-limit", "timeout", "memory-limit", "output-limit", "input-limit", "cancelled", "incomplete-facts", "empty-subject", "unsupported-semantics", "engine-missing", "engine-changed", "engine-incompatible", "engine-crashed", "malformed-reply", "identity-mismatch"];
export type Reason = (typeof REASONS)[number];
export declare const WitnessStepSchema: z.ZodObject<{
    action: z.ZodString;
    state: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, z.core.$strict>;
export declare const ReportSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-verification-report/v1">;
    outcome: z.ZodEnum<{
        counterexample: "counterexample";
        error: "error";
        inconclusive: "inconclusive";
        proved: "proved";
        unsupported: "unsupported";
    }>;
    reason: z.ZodNullable<z.ZodEnum<{
        cancelled: "cancelled";
        "empty-subject": "empty-subject";
        "engine-changed": "engine-changed";
        "engine-crashed": "engine-crashed";
        "engine-incompatible": "engine-incompatible";
        "engine-missing": "engine-missing";
        "identity-mismatch": "identity-mismatch";
        "incomplete-facts": "incomplete-facts";
        "input-limit": "input-limit";
        "malformed-reply": "malformed-reply";
        "memory-limit": "memory-limit";
        "output-limit": "output-limit";
        "state-limit": "state-limit";
        timeout: "timeout";
        "unsupported-semantics": "unsupported-semantics";
    }>>;
    detail: z.ZodString;
    repository: z.ZodString;
    head: z.ZodString;
    model: z.ZodEnum<{
        "dispatcher-completion/v1": "dispatcher-completion/v1";
        "dispatcher-launch/v1": "dispatcher-launch/v1";
        "dispatcher-lifecycle/v1": "dispatcher-lifecycle/v1";
        "graph-policy/v1": "graph-policy/v1";
        "policy-relaxation/v1": "policy-relaxation/v1";
    }>;
    inputDigest: z.ZodString;
    policyDigest: z.ZodNullable<z.ZodString>;
    engine: z.ZodObject<{
        id: z.ZodLiteral<"blood">;
        version: z.ZodNullable<z.ZodString>;
        sha256: z.ZodNullable<z.ZodString>;
        compiler: z.ZodString;
        checker: z.ZodString;
        containment: z.ZodNullable<z.ZodEnum<{
            bubblewrap: "bubblewrap";
            "macos-sandbox": "macos-sandbox";
            none: "none";
        }>>;
    }, z.core.$strict>;
    bounds: z.ZodObject<{
        candidates: z.ZodNumber;
        jobs: z.ZodNumber;
        workers: z.ZodNumber;
        attempts: z.ZodNumber;
        concurrent: z.ZodNumber;
    }, z.core.$strict>;
    limits: z.ZodObject<{
        timeoutMs: z.ZodDefault<z.ZodNumber>;
        maxStates: z.ZodDefault<z.ZodNumber>;
        maxInputBytes: z.ZodDefault<z.ZodNumber>;
        maxOutputBytes: z.ZodDefault<z.ZodNumber>;
        maxMemoryMiB: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>;
    weakened: z.ZodNullable<z.ZodString>;
    complete: z.ZodBoolean;
    states: z.ZodNumber;
    transitions: z.ZodNumber;
    depth: z.ZodNumber;
    relevant: z.ZodNumber;
    property: z.ZodNullable<z.ZodString>;
    witness: z.ZodArray<z.ZodObject<{
        action: z.ZodString;
        state: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    }, z.core.$strict>>;
    imports: z.ZodArray<z.ZodObject<{
        from: z.ZodString;
        to: z.ZodString;
        fromDomain: z.ZodString;
        toDomain: z.ZodString;
    }, z.core.$strict>>;
    circles: z.ZodArray<z.ZodObject<{
        files: z.ZodArray<z.ZodString>;
        path: z.ZodArray<z.ZodString>;
    }, z.core.$strict>>;
    gaps: z.ZodArray<z.ZodString>;
}, z.core.$strict>;
export type VerificationReport = z.infer<typeof ReportSchema>;
export declare const ENGINE_STATES: readonly ["disabled", "missing", "unsupported", "incompatible", "ready", "error"];
export interface EngineStatus {
    readonly state: (typeof ENGINE_STATES)[number];
    readonly detail: string;
    readonly platform: string;
    readonly path: string | null;
    readonly sha256: string | null;
    readonly version: string | null;
    /** Null when it was not started: nothing was contained then. */
    readonly containment: Containment | null;
}
export interface VerificationEngine {
    /** `start: false` looks at the settings and the file's digest, and starts nothing. */
    inspect(options?: {
        readonly signal?: AbortSignal;
        readonly start?: boolean;
    }): Promise<EngineStatus>;
    verify(input: VerificationInput, limits: Limits, signal?: AbortSignal): Promise<VerificationReport>;
}
/**
 * Exit statuses, aligned with comforge's own: 0 all proved, 1 a counterexample, 4 anything less. A
 * report about a changed model says nothing about Comforge, so it is never a success.
 */
export declare function exitStatus(reports: readonly (Pick<VerificationReport, "outcome"> & Partial<Pick<VerificationReport, "weakened">>)[]): 0 | 1 | 4;
