/**
 * Reads what `comforge verification check --scope consumer --json` wrote, from a file that somebody else has.
 * As with the built-in models, nothing is run and nothing is believed: a file that contradicts itself is
 * refused, and one that does not is still only a claim.
 */
import { z } from "zod";
import { type ModelReport } from "./modelEngine.ts";
export declare const ModelRunSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-model-run/v1">;
    action: z.ZodLiteral<"check">;
    scope: z.ZodLiteral<"consumer">;
    state: z.ZodLiteral<"completed">;
    head: z.ZodString;
    outcome: z.ZodEnum<{
        counterexample: "counterexample";
        disagreement: "disagreement";
        incomplete: "incomplete";
        proved: "proved";
    }>;
    advisory: z.ZodLiteral<true>;
    notAsked: z.ZodArray<z.ZodString>;
    results: z.ZodArray<z.ZodObject<{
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
    }, z.core.$strict>>;
}, z.core.$strict>;
export type ModelRun = z.infer<typeof ModelRunSchema>;
export type ModelRunRead = {
    readonly ok: true;
    readonly run: ModelRun;
} | {
    readonly ok: false;
    readonly why: string;
};
/** `raw`: the parsed file. */
export declare function readModelRun(raw: unknown): ModelRunRead;
/** What a reader wants to know of one model, without its states. */
export declare const modelClaims: (r: ModelReport) => {
    namespace: string;
    engine: {
        id: string;
        version: string;
        protocol: 1;
        sha256: string | null;
        compiler: string | null;
        containment: "bubblewrap" | "macos-sandbox" | "none" | null;
    };
    sourceDigest: string | null;
    bounds: Record<string, number>;
    assumptions: string[];
    invariants: string[];
    guards: {
        caught: number;
        redundant: number;
        /** Those whose loss does not do what is declared, or was not found out. */
        open: string[];
        declared: number;
    };
};
