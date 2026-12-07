/**
 * The reference revision for freshness: the head of the repository's `main` branch on GitHub,
 * read with the public REST API (an optional read-only token raises the rate limit). Cached for
 * a minute on success. A failed or malformed answer is `referenceHead: null`, which the published
 * contract labels `unknown`: a GitHub outage never reads as current.
 */
import type { Env } from "./env.ts";

export const BASE_BRANCH = "main";
const SUCCESS_TTL_MS = 60_000;
const FAILURE_TTL_MS = 15_000;
const TIMEOUT_MS = 3_000;
const SHA = /^[0-9a-f]{40}$/;

export interface ReferenceReader {
  read(): Promise<{ referenceHead: string | null }>;
}

export function referenceReader(
  env: Pick<Env, "GITHUB_READ_TOKEN">,
  repository: string,
  options: { fetch?: typeof fetch; now?: () => number } = {},
): ReferenceReader {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  let cached: { head: string | null; until: number } | null = null;
  return {
    async read() {
      if (cached && now() < cached.until) return { referenceHead: cached.head };
      let head: string | null = null;
      try {
        const headers: Record<string, string> = {
          accept: "application/vnd.github.sha",
          "user-agent": "comforge-knowledge-mcp",
          "x-github-api-version": "2022-11-28",
        };
        if (env.GITHUB_READ_TOKEN) headers.authorization = `Bearer ${env.GITHUB_READ_TOKEN}`;
        const response = await doFetch(
          `https://api.github.com/repos/${repository}/commits/${BASE_BRANCH}`,
          { headers, signal: AbortSignal.timeout(TIMEOUT_MS) },
        );
        const text = response.ok ? (await response.text()).trim() : "";
        head = SHA.test(text) ? text : null;
      } catch {
        head = null;
      }
      cached = { head, until: now() + (head ? SUCCESS_TTL_MS : FAILURE_TTL_MS) };
      return { referenceHead: head };
    },
  };
}
