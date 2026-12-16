/**
 * Result shaping: summary first, bounded, paginated, redacted.
 *
 * A tool result is `{schema, tool, ok, summary, data, page?}`; a refusal is a structured
 * error `{schema, code, message, exit, retryable, hint?, detail?}` returned with `isError`.
 * Nothing here decides governance: codes and exit classes are @comforge/cli's own.
 */
import { type ServiceError } from "@comforge/cli";
import { ERROR_SCHEMA, RESULT_SCHEMA, type ToolName } from "./contracts.ts";
export interface McpError {
    schema: typeof ERROR_SCHEMA;
    code: string;
    message: string;
    /** @comforge/cli exit class: 1 refused, 2 usage, 3 failed, 4 incomplete. */
    exit: number;
    retryable: boolean;
    hint?: string;
    detail?: Record<string, unknown>;
}
export declare class ToolRefusal extends Error {
    readonly code: string;
    readonly exit: number;
    readonly detail: Record<string, unknown>;
    readonly hint: string | undefined;
    constructor(code: string, message: string, exit?: number, detail?: Record<string, unknown>, hint?: string);
}
/** Codes this server adds; every other code is @comforge/cli's. */
export declare const MCP_CODES: {
    readonly "unknown-repository": "the repository id is not allowlisted for this principal";
    readonly "repository-mismatch": "the repository's trusted configuration names another repository";
    readonly "profile-denied": "the principal's profiles do not include this tool";
    readonly "execution-unavailable": "this transport has no host-provided isolation for repository commands";
    readonly "command-scope-unsupported": "the published grant format cannot scope a grant to this command";
    readonly "result-too-large": "the request would return more than the result bound";
    readonly unavailable: "the published dependency does not provide this read";
    readonly "checkout-required": "the tool needs a repository checkout; this repository is served without one";
    readonly "config-missing": "the host supplied no trusted configuration for this repository";
    readonly "config-stale": "the host's trusted configuration snapshot is older than allowed";
    readonly "config-mismatch": "the configuration is not the pinned one, or not what GitHub holds at its revision";
    readonly "credential-rejected": "GitHub did not accept the server's read credential (401)";
    readonly "credential-forbidden": "GitHub refused this read for the server's credential (403): it lacks the permission or repository access";
    readonly "operation-not-served": "the host does not serve this governed publication for this repository";
    readonly "repository-not-served": "no knowledge (for the dispatch tools: no dispatch feed) is served for this repository id: unknown, not this principal's, or without a source";
    readonly "index-unavailable": "the repository's knowledge index or bundle cannot answer: missing, rejected or unreadable";
    readonly "index-busy": "another process is writing the knowledge index";
    readonly "feed-unavailable": "the host's dispatch feed for this repository could not be read; no other repository's is used";
    readonly "index-stale": "the knowledge index could not be brought up to date, and the host does not serve stale answers";
    readonly "task-limit": "too many tasks are working for this principal or this server";
    readonly "worker-lost": "the task's worker stopped renewing its claim before the task finished";
    readonly "task-timeout": "the task did not finish within its time limit";
    readonly "task-stopped": "the server stopped the task";
    readonly "worker-failed": "the task's worker failed";
    readonly "head-unknown": "the initiative checkout's head could not be read, so the task was not run";
    readonly "head-moved": "the initiative checkout's head moved after the task was submitted, so it was not run";
    readonly "initiative-busy": "a task for this initiative is already working";
    readonly "task-unauthorized": "the host does not permit this principal to run the tool as a task";
    readonly "quota-exceeded": "the host's quota for this tool refused the task";
    readonly "revision-moved": "what the task was bound to changed after it was submitted, so it was not run";
    readonly "outcome-unknown": "the task's worker stopped after its call started, or its handler did not stop when asked; whether the call took effect is unknown";
    readonly "task-failed": "the tool's handler failed or returned no result";
};
/** Replaces every value a caller must never see: the call's credentials and secret-like text. */
export declare function redact(value: unknown, secrets: readonly string[]): unknown;
export declare function fromServiceError(error: ServiceError): McpError;
/** The remedy for a code, as a refusal carries it (a failed task carries it in `error.data`). */
export declare function hintFor(code: string): string | undefined;
export declare function fromRefusal(r: ToolRefusal): McpError;
export declare function internalError(): McpError;
/** Truncates long strings and caps the serialized size of a value. */
export declare function bound(value: unknown, maxChars?: number): unknown;
export declare function excerpt(text: string, detail: boolean): {
    text: string;
    truncated: boolean;
};
export interface Page<T> {
    items: T[];
    page: {
        cursor: string;
        next: string | null;
        total: number;
        pageSize: number;
    };
}
export declare function paginate<T>(all: readonly T[], cursor?: string, pageSize?: number): Page<T>;
export interface ToolSuccess {
    schema: typeof RESULT_SCHEMA;
    tool: ToolName;
    ok: true;
    /** @comforge/cli exit class of the result: 0, or 1 for a recorded FAIL (verify). */
    exit: number;
    summary: string;
    data: Record<string, unknown>;
    page?: Page<unknown>["page"];
    /**
     * Content blocks beside the JSON text: an artifact's native image, its bytes as an embedded
     * resource, or a link to a host-issued download. Never part of `structuredContent`, never base64 inside model-visible text.
     */
    media?: ({
        type: "image";
        data: string;
        mimeType: string;
    } | {
        type: "resource_link";
        uri: string;
        name: string;
        mimeType: string;
    } | {
        type: "resource";
        resource: {
            uri: string;
            mimeType: string;
            blob: string;
        };
    })[];
}
export declare function success(tool: ToolName, summary: string, data: Record<string, unknown>, page?: Page<unknown>["page"], exit?: number): ToolSuccess;
/** A delivery the CLI recorded as incomplete: its code, at the stage that failed. */
export declare function incompleteDelivery(v: {
    delivery: string;
    attempt?: number;
    failedStage?: string;
    stages: Record<string, unknown>;
    error?: {
        code?: string;
        message: string;
        detail?: unknown;
    };
}, exit: number): McpError;
