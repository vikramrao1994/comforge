import { z } from "zod";
/**
 * 0.9.0 (issue #216, R2): a held job (or a read-only audit) handed to a person's own terminal
 * agent. The handoff is typed facts and one fixed text made from them. It carries no credential,
 * grant, answer or transcript, and it gives nothing: whoever pastes it works under their own
 * client's permissions and Comforge's ordinary gates.
 */
export declare const HANDOFF_SCHEMA = "comforge-manual-handoff/v1";
export declare const HANDOFF_CLIENTS: readonly ["claude-code", "codex", "generic"];
export type HandoffClient = (typeof HANDOFF_CLIENTS)[number];
export declare const ManualHandoffSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-manual-handoff/v1">;
    id: z.ZodString;
    repositoryKey: z.ZodString;
    repository: z.ZodOptional<z.ZodString>;
    repositoryId: z.ZodOptional<z.ZodNumber>;
    ticket: z.ZodOptional<z.ZodString>;
    issue: z.ZodOptional<z.ZodNumber>;
    pullRequest: z.ZodOptional<z.ZodNumber>;
    jobId: z.ZodOptional<z.ZodString>;
    auditRunId: z.ZodOptional<z.ZodString>;
    initiative: z.ZodOptional<z.ZodString>;
    specificationDigest: z.ZodOptional<z.ZodString>;
    baseSha: z.ZodString;
    candidateSha: z.ZodString;
    checkout: z.ZodString;
    gitDirectory: z.ZodOptional<z.ZodString>;
    checkpoint: z.ZodString;
    attempt: z.ZodOptional<z.ZodNumber>;
    maxAttempts: z.ZodOptional<z.ZodNumber>;
    reasonCode: z.ZodString;
    dirtySummary: z.ZodObject<{
        tracked: z.ZodNumber;
        untracked: z.ZodNumber;
        paths: z.ZodArray<z.ZodString>;
    }, z.core.$strict>;
    validation: z.ZodObject<{
        status: z.ZodEnum<{
            fail: "fail";
            incomplete: "incomplete";
            "not-run": "not-run";
            pass: "pass";
        }>;
        head: z.ZodOptional<z.ZodString>;
        receiptDigest: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    artifactRefs: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        sha256: z.ZodString;
    }, z.core.$strict>>;
    knowledgeRefs: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        section: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    excerpts: z.ZodArray<z.ZodString>;
    recovery: z.ZodString;
    readOnly: z.ZodBoolean;
    createdAt: z.ZodString;
    state: z.ZodEnum<{
        exported: "exported";
        preview: "preview";
        stale: "stale";
    }>;
}, z.core.$strict>;
export type ManualHandoff = z.infer<typeof ManualHandoffSchema>;
/** One line of text from outside: control characters and secret-shaped values gone, bounded. */
export declare function handoffText(text: string, max?: number): string;
export declare function handoffId(facts: Record<string, unknown>): string;
/** `git status --porcelain=v1 -z` as counts and a few paths. */
export declare function dirtySummaryOf(status: string): ManualHandoff["dirtySummary"];
/** The text to paste. Made from a validated record; nothing in it is run by Comforge. */
export declare function renderHandoff(raw: ManualHandoff, client: HandoffClient): string;
