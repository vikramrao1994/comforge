/**
 * The reference revision for freshness: the head of the repository's `main` branch on GitHub,
 * read with the public REST API (an optional read-only token raises the rate limit). A failed or
 * malformed answer is `referenceHead: null`, which the published contract labels `unknown`: a
 * GitHub outage never reads as current, and a head read earlier is never served once its minute
 * is over.
 *
 * Bounded upstream traffic, per snapshot Durable Object:
 *   - one lookup in flight at a time; concurrent reads share it;
 *   - a verified head is reused for SUCCESS_TTL_MS;
 *   - a failure is reused for FAILURE_TTL_MS, doubling with each consecutive failure up to
 *     MAX_BACKOFF_MS; a rate-limited answer waits until GitHub's own reset (`retry-after` or
 *     `x-ratelimit-reset`), within MAX_BACKOFF_MS;
 *   - each lookup has a TIMEOUT_MS deadline and is never retried within the same read.
 *
 * Each outbound lookup writes one metadata-only `knowledge-freshness` line (see `FreshnessLog`):
 * the reason code, the HTTP status, whether a token was configured, and GitHub's rate-limit
 * counters. Never the token, a response body, a header value other than those counters, or an IP.
 */
import type { Env } from "./env.ts";

export const BASE_BRANCH = "main";
export const SUCCESS_TTL_MS = 60_000;
export const FAILURE_TTL_MS = 15_000;
export const MAX_BACKOFF_MS = 5 * 60_000;
export const TIMEOUT_MS = 3_000;
const SHA = /^[0-9a-f]{40}$/;

/** Why a lookup produced (or did not produce) a verified head. A closed set. */
export type FreshnessReason =
  | "ok"
  | "rate_limited"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "upstream_error"
  | "http_error"
  | "invalid_response"
  | "timeout"
  | "network_error";

/** The one log record a lookup writes. Closed keys; numbers and fixed strings only. */
export interface FreshnessLog {
  type: "knowledge-freshness";
  reason: FreshnessReason;
  /** HTTP status, or null when no response arrived. */
  status: number | null;
  token: "present" | "absent";
  durationMs: number;
  /** GitHub's `x-ratelimit-limit` / `-remaining`, when sent (60 anonymous, more with a token). */
  rateLimit: number | null;
  rateRemaining: number | null;
  /** How long this outcome is reused before the next lookup. */
  reuseMs: number;
  consecutiveFailures: number;
}

export interface ReferenceReader {
  read(): Promise<{ referenceHead: string | null }>;
}

interface Outcome {
  head: string | null;
  reason: FreshnessReason;
  status: number | null;
  rateLimit: number | null;
  rateRemaining: number | null;
  /** Milliseconds until GitHub says the limit resets, when it says so. */
  resetInMs: number | null;
}

const int = (value: string | null): number | null =>
  value !== null && /^\d{1,12}$/.test(value.trim()) ? Number(value.trim()) : null;

/** Classifies one GitHub answer without keeping anything from its body except a valid SHA. */
async function classify(response: Response, nowMs: number): Promise<Outcome> {
  const rateLimit = int(response.headers.get("x-ratelimit-limit"));
  const rateRemaining = int(response.headers.get("x-ratelimit-remaining"));
  const retryAfter = int(response.headers.get("retry-after"));
  const reset = int(response.headers.get("x-ratelimit-reset"));
  const resetInMs =
    retryAfter !== null
      ? retryAfter * 1000
      : reset !== null && rateRemaining === 0
        ? Math.max(0, reset * 1000 - nowMs)
        : null;
  const base = { status: response.status, rateLimit, rateRemaining, resetInMs };
  if (response.ok) {
    const text = (await response.text()).trim();
    return SHA.test(text)
      ? { head: text, reason: "ok", ...base }
      : { head: null, reason: "invalid_response", ...base };
  }
  // The body is not read: it is not needed, and it is never logged.
  await response.body?.cancel().catch(() => {});
  const limited =
    response.status === 429 ||
    (response.status === 403 && (rateRemaining === 0 || retryAfter !== null));
  const reason: FreshnessReason = limited
    ? "rate_limited"
    : response.status === 401
      ? "unauthorized"
      : response.status === 403
        ? "forbidden"
        : response.status === 404
          ? "not_found"
          : response.status >= 500
            ? "upstream_error"
            : "http_error";
  return { head: null, reason, ...base };
}

export function referenceReader(
  env: Pick<Env, "GITHUB_READ_TOKEN">,
  repository: string,
  options: {
    fetch?: typeof fetch;
    now?: () => number;
    log?: (record: FreshnessLog) => void;
    timeoutMs?: number;
  } = {},
): ReferenceReader {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const log = options.log ?? ((record: FreshnessLog) => console.log(JSON.stringify(record)));
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  let cached: { head: string | null; until: number } | null = null;
  let inflight: Promise<string | null> | null = null;
  let failures = 0;

  async function lookup(): Promise<string | null> {
    const started = now();
    let outcome: Outcome;
    try {
      const headers: Record<string, string> = {
        accept: "application/vnd.github.sha",
        "user-agent": "comforge-knowledge-mcp",
        "x-github-api-version": "2022-11-28",
      };
      if (env.GITHUB_READ_TOKEN) headers.authorization = `Bearer ${env.GITHUB_READ_TOKEN}`;
      const response = await doFetch(
        `https://api.github.com/repos/${repository}/commits/${BASE_BRANCH}`,
        { headers, signal: AbortSignal.timeout(timeoutMs) },
      );
      outcome = await classify(response, now());
    } catch (error) {
      const name = (error as { name?: unknown })?.name;
      outcome = {
        head: null,
        reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network_error",
        status: null,
        rateLimit: null,
        rateRemaining: null,
        resetInMs: null,
      };
    }
    let reuseMs: number;
    if (outcome.head) {
      failures = 0;
      reuseMs = SUCCESS_TTL_MS;
    } else {
      failures += 1;
      const backoff = Math.min(MAX_BACKOFF_MS, FAILURE_TTL_MS * 2 ** Math.min(failures - 1, 10));
      reuseMs =
        outcome.reason === "rate_limited" && outcome.resetInMs !== null
          ? Math.min(MAX_BACKOFF_MS, Math.max(backoff, outcome.resetInMs))
          : backoff;
    }
    const finished = now();
    cached = { head: outcome.head, until: finished + reuseMs };
    try {
      log({
        type: "knowledge-freshness",
        reason: outcome.reason,
        status: outcome.status,
        token: env.GITHUB_READ_TOKEN ? "present" : "absent",
        durationMs: Math.max(0, finished - started),
        rateLimit: outcome.rateLimit,
        rateRemaining: outcome.rateRemaining,
        reuseMs,
        consecutiveFailures: failures,
      });
    } catch {
      // Logging never changes the answer.
    }
    return outcome.head;
  }

  return {
    async read() {
      if (cached && now() < cached.until) return { referenceHead: cached.head };
      inflight ??= lookup().finally(() => {
        inflight = null;
      });
      return { referenceHead: await inflight };
    },
  };
}
