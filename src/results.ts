/**
 * Result shaping: summary first, bounded, paginated, redacted.
 *
 * A tool result is `{schema, tool, ok, summary, data, page?}`; a refusal is a structured
 * error `{schema, code, message, exit, retryable, hint?, detail?}` returned with `isError`.
 * Nothing here decides governance: codes and exit classes are @comforge/cli's own.
 */
import { detectSecrets, type ServiceError } from "@comforge/cli";
import { ERROR_SCHEMA, LIMITS, RESULT_SCHEMA, type ToolName } from "./contracts.ts";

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

export class ToolRefusal extends Error {
  readonly code: string;
  readonly exit: number;
  readonly detail: Record<string, unknown>;
  readonly hint: string | undefined;
  constructor(
    code: string,
    message: string,
    exit = 1,
    detail: Record<string, unknown> = {},
    hint?: string,
  ) {
    super(message);
    this.code = code;
    this.exit = exit;
    this.detail = detail;
    this.hint = hint;
  }
}

/** Codes this server adds; every other code is @comforge/cli's. */
export const MCP_CODES = {
  "unknown-repository": "the repository id is not allowlisted for this principal",
  "repository-mismatch": "the repository's trusted configuration names another repository",
  "profile-denied": "the principal's profiles do not include this tool",
  "execution-unavailable": "this transport has no host-provided isolation for repository commands",
  "command-scope-unsupported": "the published grant format cannot scope a grant to this command",
  "result-too-large": "the request would return more than the result bound",
  unavailable: "the published dependency does not provide this read",
  "checkout-required":
    "the tool needs a repository checkout; this repository is served without one",
  "config-missing": "the host supplied no trusted configuration for this repository",
  "config-stale": "the host's trusted configuration snapshot is older than allowed",
  "config-mismatch":
    "the configuration is not the pinned one, or not what GitHub holds at its revision",
  "credential-rejected": "GitHub did not accept the server's read credential (401)",
  "credential-forbidden":
    "GitHub refused this read for the server's credential (403): it lacks the permission or repository access",
  "operation-not-served": "the host does not serve this governed publication for this repository",
  "repository-not-served":
    "no knowledge (for the dispatch tools: no dispatch feed) is served for this repository id: unknown, not this principal's, or without a source",
  "index-unavailable":
    "the repository's knowledge index or bundle cannot answer: missing, rejected or unreadable",
  "index-busy": "another process is writing the knowledge index",
  "feed-unavailable":
    "the host's dispatch feed for this repository could not be read; no other repository's is used",
  "index-stale":
    "the knowledge index could not be brought up to date, and the host does not serve stale answers",
  "task-limit": "too many tasks are working for this principal or this server",
  "worker-lost": "the task's worker stopped renewing its claim before the task finished",
  "task-timeout": "the task did not finish within its time limit",
  "task-stopped": "the server stopped the task",
  "worker-failed": "the task's worker failed",
  "head-unknown": "the initiative checkout's head could not be read, so the task was not run",
  "head-moved":
    "the initiative checkout's head moved after the task was submitted, so it was not run",
  "initiative-busy": "a task for this initiative is already working",
  "task-unauthorized": "the host does not permit this principal to run the tool as a task",
  "quota-exceeded": "the host's quota for this tool refused the task",
  "revision-moved": "what the task was bound to changed after it was submitted, so it was not run",
  "outcome-unknown":
    "the task's worker stopped after its call started, or its handler did not stop when asked; whether the call took effect is unknown",
  "task-failed": "the tool's handler failed or returned no result",
} as const;

const HINTS: Record<string, string> = {
  "authorization-required":
    "the trusted configuration has no security.authorization; that is an owner decision",
  unauthorized:
    "a write needs a valid owner grant for this initiative and head (operator mode needs none)",
  "credential-missing":
    "the server has no credential for this repository; credentials are server-owned",
  "validation-missing": "run comforge_verify on this exact commit first",
  stale: "re-read the pull request or initiative; the head moved",
  "untrusted-config-change": "configuration changes take effect only from the trusted base branch",
  incomplete: "call comforge_recover, then retry",
  ambiguous: "call comforge_recover; an earlier write may have been applied",
  cancelled: "the call stopped between stages; comforge_status shows where",
  "execution-unavailable": "use a local stdio server, or a host that provides isolation",
  "command-scope-unsupported": "run cleanup through the comforge CLI as the owner",
  "unknown-repository": "comforge_capabilities lists the repositories you may use",
  "checkout-required": "use a local stdio server bound to a checkout of this repository",
  "config-stale": "the host refreshes its snapshot; retry later",
  "credential-rejected":
    "the server's own read credential is invalid or expired; the server owner replaces it. No grant changes this",
  "credential-forbidden":
    "the server's own read credential lacks this read's GitHub permission (for example Checks: read on a private repository); the server owner widens that credential's read permissions. No grant or write authorization changes this",
  "operation-not-served": "comforge_capabilities lists the governed publications per repository",
  "repository-not-served":
    "comforge_capabilities lists the repositories with knowledge and with a dispatch feed",
  "feed-unavailable": "the host repairs its receiver's store; retry later",
  "index-unavailable": "the host rebuilds or redeploys the index; no other repository's is used",
  "index-busy": "retry shortly",
  "index-stale": "the host repairs the checkout or rebuilds the index",
  "task-limit": "poll or cancel a working task, or call without a task",
  "worker-lost": "nothing was retried; call again if the work is still needed",
  "task-timeout":
    "a command already running ends at its own configured timeout; call again if needed",
  "head-unknown": "comforge_context with the initiative shows the checkout's state",
  "task-stopped": "the server shut down; call again if the work is still needed",
  "worker-failed": "nothing was retried; call again, or call without a task",
  "head-moved": "call again: the new call is bound to the head the checkout has now",
  "initiative-busy": "poll the working task, or call again when it has finished",
  "task-unauthorized": "the host decides who may run its tools",
  "quota-exceeded": "the host's quota applies to tasks and ordinary calls alike",
  "revision-moved": "call again: the new call is bound to the current revision",
  "outcome-unknown":
    "nothing was retried; check the effect before calling again, which starts a new task",
  "task-failed": "nothing was retried; call again if the work is still needed",
};

/** Retrying the same call can help only for transient failures, never for a refusal. */
const RETRYABLE = new Set(["git-failed", "github-failed", "io", "ledger", "index-busy"]);

/** Replaces every value a caller must never see: the call's credentials and secret-like text. */
export function redact(value: unknown, secrets: readonly string[]): unknown {
  const known = secrets.filter((s) => s.length >= 8);
  const visit = (v: unknown, depth: number): unknown => {
    if (depth > 12) return "[depth limit]";
    if (typeof v === "string") {
      let out = v;
      for (const s of known) out = out.split(s).join("[redacted]");
      return detectSecrets(out).count > 0 ? "[redacted: secret-like text]" : out;
    }
    if (Array.isArray(v)) return v.map((x) => visit(x, depth + 1));
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([k]) => !/token|secret|password|passphrase|privatekey/i.test(k))
          .map(([k, x]) => [k, visit(x, depth + 1)]),
      );
    return v;
  };
  return visit(value, 0);
}

export function fromServiceError(error: ServiceError): McpError {
  return {
    schema: ERROR_SCHEMA,
    code: error.code,
    message: error.message,
    exit: error.exit,
    retryable: RETRYABLE.has(error.code),
    ...(HINTS[error.code] ? { hint: HINTS[error.code] } : {}),
    ...(Object.keys(error.detail ?? {}).length > 0
      ? { detail: bound(error.detail, 4_000) as Record<string, unknown> }
      : {}),
  };
}

/** The remedy for a code, as a refusal carries it (a failed task carries it in `error.data`). */
export function hintFor(code: string): string | undefined {
  return HINTS[code];
}

export function fromRefusal(r: ToolRefusal): McpError {
  return {
    schema: ERROR_SCHEMA,
    code: r.code,
    message: r.message,
    exit: r.exit,
    // A server refusal is final, except a snapshot the host will refresh and a busy index.
    retryable:
      r.code === "config-stale" ||
      r.code === "index-busy" ||
      r.code === "task-limit" ||
      r.code === "initiative-busy",
    ...((r.hint ?? HINTS[r.code]) ? { hint: r.hint ?? HINTS[r.code] } : {}),
    ...(Object.keys(r.detail).length > 0 ? { detail: r.detail } : {}),
  };
}

export function internalError(): McpError {
  return {
    schema: ERROR_SCHEMA,
    code: "internal",
    message: "the server failed unexpectedly; nothing about the failure is returned",
    exit: 3,
    retryable: false,
  };
}

/** Truncates long strings and caps the serialized size of a value. */
export function bound(value: unknown, maxChars: number = LIMITS.maxResultChars): unknown {
  const clip = (v: unknown, depth: number): unknown => {
    if (typeof v === "string")
      return v.length > LIMITS.detailChars ? `${v.slice(0, LIMITS.detailChars)}… [truncated]` : v;
    if (depth > 12) return "[depth limit]";
    if (Array.isArray(v)) return v.map((x) => clip(x, depth + 1));
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, clip(x, depth + 1)]),
      );
    return v;
  };
  const clipped = clip(value, 0);
  const text = JSON.stringify(clipped) ?? "null";
  if (text.length <= maxChars) return clipped;
  return {
    truncated: true,
    chars: text.length,
    excerpt: `${text.slice(0, Math.max(0, maxChars - 200))}…`,
  };
}

export function excerpt(text: string, detail: boolean) {
  const max = detail ? LIMITS.detailChars : LIMITS.excerptChars;
  return text.length > max
    ? { text: text.slice(0, max), truncated: true }
    : { text, truncated: false };
}

export interface Page<T> {
  items: T[];
  page: { cursor: string; next: string | null; total: number; pageSize: number };
}

export function paginate<T>(all: readonly T[], cursor?: string, pageSize?: number): Page<T> {
  const size = Math.min(pageSize ?? LIMITS.pageSize, LIMITS.maxPageSize);
  const start = cursor ? Number(cursor) : 0;
  const items = all.slice(start, start + size);
  const nextAt = start + items.length;
  return {
    items,
    page: {
      cursor: String(start),
      next: nextAt < all.length ? String(nextAt) : null,
      total: all.length,
      pageSize: size,
    },
  };
}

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
  media?: (
    | { type: "image"; data: string; mimeType: string }
    | { type: "resource_link"; uri: string; name: string; mimeType: string }
    | { type: "resource"; resource: { uri: string; mimeType: string; blob: string } }
  )[];
}

export function success(
  tool: ToolName,
  summary: string,
  data: Record<string, unknown>,
  page?: Page<unknown>["page"],
  exit = 0,
): ToolSuccess {
  return { schema: RESULT_SCHEMA, tool, ok: true, exit, summary, data, ...(page ? { page } : {}) };
}

/** A delivery the CLI recorded as incomplete: its code, at the stage that failed. */
export function incompleteDelivery(
  v: {
    delivery: string;
    attempt?: number;
    failedStage?: string;
    stages: Record<string, unknown>;
    error?: { code?: string; message: string; detail?: unknown };
  },
  exit: number,
): McpError {
  const code = v.error?.code ?? "incomplete";
  return {
    schema: ERROR_SCHEMA,
    code,
    message: v.error?.message ?? "the delivery is incomplete",
    exit,
    retryable: RETRYABLE.has(code),
    ...(HINTS[code] ? { hint: HINTS[code] } : {}),
    detail: bound(
      {
        delivery: v.delivery,
        attempt: v.attempt ?? null,
        failedStage: v.failedStage ?? null,
        stages: v.stages,
        cause: v.error?.detail ?? null,
      },
      6_000,
    ) as Record<string, unknown>,
  };
}
