import { z } from "zod";
import { type Candidate } from "./model.ts";
/**
 * What a later launch is told about the earlier ones: typed identifiers only, validated here
 * again. Never a previous agent's words, its output or a client session: the work so far is in
 * the checkout (commits and the working tree), and the agent reads it there as untrusted data.
 */
export declare const ContinuationSchema: z.ZodObject<{
    attempt: z.ZodNumber;
    previousAgent: z.ZodString;
    reason: z.ZodEnum<{
        "agent-auth-lost": "agent-auth-lost";
        "agent-auth-missing": "agent-auth-missing";
        "agent-auth-unaccepted": "agent-auth-unaccepted";
        "agent-blocked": "agent-blocked";
        "agent-cancelled": "agent-cancelled";
        "agent-cooldown": "agent-cooldown";
        "agent-exit": "agent-exit";
        "agent-no-outcome": "agent-no-outcome";
        "agent-provider-outage": "agent-provider-outage";
        "agent-settings-changed": "agent-settings-changed";
        "agent-timeout": "agent-timeout";
        "agent-unavailable": "agent-unavailable";
        "agent-unsupported-version": "agent-unsupported-version";
        "agent-usage-limit": "agent-usage-limit";
        answered: "answered";
        "authorization-conflict": "authorization-conflict";
        "authorization-exhausted": "authorization-exhausted";
        "authorization-expired": "authorization-expired";
        "authorization-invalid": "authorization-invalid";
        "authorization-mismatch": "authorization-mismatch";
        "authorization-missing": "authorization-missing";
        "authorization-replayed": "authorization-replayed";
        "authorization-revoked": "authorization-revoked";
        "auto-retry": "auto-retry";
        "awaiting-answer": "awaiting-answer";
        "base-not-allowed": "base-not-allowed";
        "bootstrap-preview": "bootstrap-preview";
        "cancelled-by-owner": "cancelled-by-owner";
        "checkout-invalid": "checkout-invalid";
        "checkout-tampered": "checkout-tampered";
        "checkout-unsafe": "checkout-unsafe";
        "ci-failing": "ci-failing";
        "ci-infrastructure": "ci-infrastructure";
        "ci-passing": "ci-passing";
        "ci-unknown": "ci-unknown";
        "command-invalid": "command-invalid";
        "completion-invalid": "completion-invalid";
        "deadline-passed": "deadline-passed";
        "delivery-incomplete": "delivery-incomplete";
        "delivery-not-authorized": "delivery-not-authorized";
        "delivery-refused": "delivery-refused";
        "delivery-unverified": "delivery-unverified";
        disabled: "disabled";
        "evidence-unprotected": "evidence-unprotected";
        "follow-up-exhausted": "follow-up-exhausted";
        "follow-up-expired": "follow-up-expired";
        "follow-up-queued": "follow-up-queued";
        "follow-up-resumed": "follow-up-resumed";
        "follow-up-skipped": "follow-up-skipped";
        "follow-up-stopped": "follow-up-stopped";
        fork: "fork";
        "head-moved": "head-moved";
        "input-changed": "input-changed";
        "input-missing": "input-missing";
        "input-revoked": "input-revoked";
        "input-unavailable": "input-unavailable";
        "input-unsafe": "input-unsafe";
        "isolation-unsupported": "isolation-unsupported";
        known: "known";
        "lease-lost": "lease-lost";
        "manual-returned": "manual-returned";
        "manual-takeover": "manual-takeover";
        "max-attempts": "max-attempts";
        "no-change": "no-change";
        "not-an-initiative": "not-an-initiative";
        paused: "paused";
        "policy-changed": "policy-changed";
        "policy-unbound": "policy-unbound";
        "policy-unenforceable": "policy-unenforceable";
        "policy-widened": "policy-widened";
        "preflight-failed": "preflight-failed";
        "prepare-failed": "prepare-failed";
        "prepare-refused": "prepare-refused";
        "process-unknown": "process-unknown";
        "profile-changed": "profile-changed";
        "publisher-untrusted": "publisher-untrusted";
        "pull-request-closed": "pull-request-closed";
        "queue-full": "queue-full";
        "reconciled-by-owner": "reconciled-by-owner";
        recovered: "recovered";
        "recovery-deadline": "recovery-deadline";
        "recovery-exhausted": "recovery-exhausted";
        "remote-diverged": "remote-diverged";
        "remote-unreadable": "remote-unreadable";
        "repository-mismatch": "repository-mismatch";
        retried: "retried";
        "review-changed": "review-changed";
        "review-missing": "review-missing";
        "review-not-actionable": "review-not-actionable";
        "secrets-missing": "secrets-missing";
        "secrets-refused": "secrets-refused";
        "secrets-unapproved": "secrets-unapproved";
        "specification-changed": "specification-changed";
        "specification-closed": "specification-closed";
        superseded: "superseded";
        "verify-failed": "verify-failed";
        "verify-unavailable": "verify-unavailable";
        "writes-unresolved": "writes-unresolved";
    }>;
    baseHead: z.ZodString;
    head: z.ZodString;
    dirty: z.ZodBoolean;
    verification: z.ZodNullable<z.ZodEnum<{
        FAIL: "FAIL";
        PASS: "PASS";
        UNAVAILABLE: "UNAVAILABLE";
    }>>;
    trailerMissing: z.ZodOptional<z.ZodBoolean>;
    invalidFields: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strict>;
export type Continuation = z.infer<typeof ContinuationSchema>;
/**
 * The one prompt every agent receives: a fixed template filled with typed identifiers that were
 * validated again here (repository name, ticket id, numbers, SHAs). No text from an issue, a
 * comment, a review or an artifact is ever placed in it: the agent reads those itself, through
 * Comforge, as untrusted data. Nothing secret is in it, so it may safely appear in a process list.
 */
export declare function agentPrompt(candidate: Candidate, options: {
    initiative: string;
    structuredOutput: boolean;
    continuation?: Continuation;
    /** 0.8.0 (issue #206 R1): checks the owner's approval defers to the owner, by name. */
    deferred?: readonly string[];
    /** Files the dispatcher wrote for this launch (absolute paths): the agent reads them as data. */
    inputs?: {
        specification?: string;
        review?: string;
        completion?: string;
        artifacts?: string;
        /** 0.4.0 revision (R3): the owner's answer to this job's last request. */
        answer?: string;
        /** 0.7.0: a CI correction's evidence (the failing checks by name; untrusted data). */
        ci?: string;
    };
}): string;
