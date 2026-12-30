import { z } from "zod";
import { type Limits } from "./contracts.ts";
import { type ModelDescriptor, type ModelPack } from "./models.ts";
import { type Run } from "./process.ts";
export declare const MODEL_PROTOCOL = 1;
export declare const MODEL_REPORT_SCHEMA = "comforge-model-report/v1";
export declare const MODEL_RUN_SCHEMA = "comforge-model-run/v1";
/** Why a model is not proved, beyond the reasons that the built-in models have. */
export declare const MODEL_REASONS: readonly ["state-limit", "timeout", "memory-limit", "output-limit", "input-limit", "cancelled", "incomplete-facts", "empty-subject", "unsupported-semantics", "engine-missing", "engine-changed", "engine-incompatible", "engine-crashed", "malformed-reply", "identity-mismatch", "engine-stale", "not-permitted", "not-contained", "guard-mismatch", "guard-not-noticed", "guard-unresolved", "no-verdict"];
export type ModelReason = (typeof MODEL_REASONS)[number];
/** Which reasons go with an outcome that is neither a proof nor a counterexample. */
export declare const MODEL_REASONS_OF: Readonly<Record<string, readonly ModelReason[]>>;
/** All that a proof of a model says of itself. */
export declare const MODEL_PROVED = "the invariants hold in every state of the model within its bounds, and the loss of each guard has the effect that is declared";
export declare const GuardResultSchema: z.ZodObject<{
    name: z.ZodString;
    expected: z.ZodString;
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
        "engine-stale": "engine-stale";
        "guard-mismatch": "guard-mismatch";
        "guard-not-noticed": "guard-not-noticed";
        "guard-unresolved": "guard-unresolved";
        "identity-mismatch": "identity-mismatch";
        "incomplete-facts": "incomplete-facts";
        "input-limit": "input-limit";
        "malformed-reply": "malformed-reply";
        "memory-limit": "memory-limit";
        "no-verdict": "no-verdict";
        "not-contained": "not-contained";
        "not-permitted": "not-permitted";
        "output-limit": "output-limit";
        "state-limit": "state-limit";
        timeout: "timeout";
        "unsupported-semantics": "unsupported-semantics";
    }>>;
    property: z.ZodNullable<z.ZodString>;
    states: z.ZodNumber;
    transitions: z.ZodNumber;
    steps: z.ZodNumber;
    ok: z.ZodBoolean;
}, z.core.$strict>;
export type GuardResult = z.infer<typeof GuardResultSchema>;
export declare const ModelReportSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-model-report/v1">;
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
        "engine-stale": "engine-stale";
        "guard-mismatch": "guard-mismatch";
        "guard-not-noticed": "guard-not-noticed";
        "guard-unresolved": "guard-unresolved";
        "identity-mismatch": "identity-mismatch";
        "incomplete-facts": "incomplete-facts";
        "input-limit": "input-limit";
        "malformed-reply": "malformed-reply";
        "memory-limit": "memory-limit";
        "no-verdict": "no-verdict";
        "not-contained": "not-contained";
        "not-permitted": "not-permitted";
        "output-limit": "output-limit";
        "state-limit": "state-limit";
        timeout: "timeout";
        "unsupported-semantics": "unsupported-semantics";
    }>>;
    detail: z.ZodString;
    repository: z.ZodString;
    head: z.ZodString;
    namespace: z.ZodString;
    model: z.ZodObject<{
        id: z.ZodString;
        says: z.ZodString;
        bounds: z.ZodRecord<z.ZodString, z.ZodNumber>;
        assumptions: z.ZodArray<z.ZodString>;
        invariants: z.ZodArray<z.ZodString>;
        guards: z.ZodRecord<z.ZodString, z.ZodString>;
    }, z.core.$strict>;
    modelDigest: z.ZodString;
    inputDigest: z.ZodString;
    sourceDigest: z.ZodNullable<z.ZodString>;
    engine: z.ZodObject<{
        id: z.ZodString;
        version: z.ZodString;
        protocol: z.ZodLiteral<1>;
        sha256: z.ZodNullable<z.ZodString>;
        compiler: z.ZodNullable<z.ZodString>;
        containment: z.ZodNullable<z.ZodEnum<{
            bubblewrap: "bubblewrap";
            "macos-sandbox": "macos-sandbox";
            none: "none";
        }>>;
    }, z.core.$strict>;
    limits: z.ZodObject<{
        timeoutMs: z.ZodDefault<z.ZodNumber>;
        maxStates: z.ZodDefault<z.ZodNumber>;
        maxInputBytes: z.ZodDefault<z.ZodNumber>;
        maxOutputBytes: z.ZodDefault<z.ZodNumber>;
        maxMemoryMiB: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>;
    complete: z.ZodBoolean;
    states: z.ZodNumber;
    transitions: z.ZodNumber;
    depth: z.ZodNumber;
    allowed: z.ZodNumber;
    refused: z.ZodNumber;
    property: z.ZodNullable<z.ZodString>;
    witness: z.ZodArray<z.ZodObject<{
        action: z.ZodString;
        state: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    }, z.core.$strict>>;
    guards: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        expected: z.ZodString;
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
            "engine-stale": "engine-stale";
            "guard-mismatch": "guard-mismatch";
            "guard-not-noticed": "guard-not-noticed";
            "guard-unresolved": "guard-unresolved";
            "identity-mismatch": "identity-mismatch";
            "incomplete-facts": "incomplete-facts";
            "input-limit": "input-limit";
            "malformed-reply": "malformed-reply";
            "memory-limit": "memory-limit";
            "no-verdict": "no-verdict";
            "not-contained": "not-contained";
            "not-permitted": "not-permitted";
            "output-limit": "output-limit";
            "state-limit": "state-limit";
            timeout: "timeout";
            "unsupported-semantics": "unsupported-semantics";
        }>>;
        property: z.ZodNullable<z.ZodString>;
        states: z.ZodNumber;
        transitions: z.ZodNumber;
        steps: z.ZodNumber;
        ok: z.ZodBoolean;
    }, z.core.$strict>>;
    resources: z.ZodObject<{
        elapsedMs: z.ZodNumber;
        totalMs: z.ZodNumber;
        peakMiB: z.ZodNullable<z.ZodNumber>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type ModelReport = z.infer<typeof ModelReportSchema>;
/** Digest of a question about a model: the same digest is the same model, commit, sources and limits. */
export declare const modelInputDigest: (q: {
    readonly repository: string;
    readonly head: string;
    readonly namespace: string;
    readonly model: ModelDescriptor;
    readonly engine: {
        readonly id: string;
        readonly version: string;
    };
    readonly sourceDigest: string | null;
    readonly limits: Limits;
}) => string;
export interface ModelEngineOptions {
    /** The repository that is judged: it may hold neither the owner's file nor an engine. */
    readonly checkout: string;
    /** The owner's file; for an embedder and tests. */
    readonly enginesFile?: string;
    /** `none` runs without the system's containment, where the owner lets the engine do so. */
    readonly containment?: "none";
    /** For tests: runs instead of a process. */
    readonly run?: (input: string, limits: Limits, signal?: AbortSignal) => Promise<Run>;
}
export interface ModelQuestion {
    readonly repository: string;
    /**
     * The commit that the report will name. It is taken as given: whoever asks makes sure that the description
     * and the engine's sources in the checkout are those of this commit, as `comforge verification` does.
     */
    readonly head: string;
    readonly pack: ModelPack;
    /** The id of one of the pack's models. */
    readonly model: string;
}
export type PackStatus = {
    readonly namespace: string;
    readonly engine: string;
    readonly source: string | null;
} & ({
    readonly state: "registered";
    readonly sha256: string;
    readonly compiler: string;
} | {
    readonly state: "unavailable";
    readonly reason: ModelReason;
    readonly detail: string;
});
export interface ModelEngine {
    /** Which engine the owner has for a pack. Nothing is started. */
    inspect(pack: ModelPack): PackStatus;
    verify(question: ModelQuestion, limits: Limits, signal?: AbortSignal): Promise<ModelReport>;
}
export declare function createModelEngine(options: ModelEngineOptions): ModelEngine;
/** A counterexample about something else shows nothing about this guard. */
export declare const guardHolds: (expected: string, found: {
    readonly outcome: string;
    readonly property: string | null;
}) => boolean;
/** Whether the engine answered, and not what the description says. */
export declare const contradicts: (g: Pick<GuardResult, "outcome">) => boolean;
/**
 * 0: every model proved with every guard as declared. 1: a counterexample, or a guard whose loss does not
 * do what is declared. 4: anything less.
 */
export declare function modelExitStatus(reports: readonly Pick<ModelReport, "outcome" | "reason">[]): 0 | 1 | 4;
export declare const modelRunOutcome: (reports: readonly Pick<ModelReport, "outcome" | "reason">[]) => "proved" | "counterexample" | "disagreement" | "incomplete";
/** What two reports about one model say differently. Time, memory and the program's bytes may differ. */
export declare function compareModelReports(a: ModelReport, b: ModelReport): string[];
