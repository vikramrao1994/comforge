/**
 * The Worker's bindings and configuration (wrangler.jsonc). Secrets are set with
 * `wrangler secret put` and never committed; see the operator runbook (README.md).
 */
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { PrincipalLimiter } from "./limiter.ts";
import type { KnowledgeSnapshot } from "./snapshotStore.ts";

export interface Env {
  /** OAuth grants, clients and tokens (hashed and encrypted by the provider). */
  OAUTH_KV: KVNamespace;
  /** Revocations and the minimum policy version, written only by the operator. */
  KNOWLEDGE_CONTROL: KVNamespace;
  SNAPSHOT: DurableObjectNamespace<KnowledgeSnapshot>;
  LIMITER: DurableObjectNamespace<PrincipalLimiter>;
  /** Injected by the OAuth provider. */
  OAUTH_PROVIDER: OAuthHelpers;

  /** Canonical origin, e.g. https://mcp.comforge.dev. The MCP endpoint is `${PUBLIC_ORIGIN}/mcp`. */
  PUBLIC_ORIGIN: string;
  /** Comma-separated numeric GitHub user ids allowed to sign in. Empty allows nobody. */
  ALLOWED_GITHUB_USER_IDS: string;
  /** Comma-separated redirect URIs clients may register (see auth.ts for the one wildcard). */
  ALLOWED_REDIRECT_URIS: string;
  /** Comma-separated `Origin` values accepted on /mcp. Empty: requests with an Origin are refused. */
  ALLOWED_ORIGINS: string;
  ENVIRONMENT: "development" | "staging" | "production";

  /** Secrets. */
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  /** HMAC key for principal pseudonyms in audit records. */
  AUDIT_PEPPER: string;
  /** Optional read-only token for the freshness lookup's rate limit. */
  GITHUB_READ_TOKEN?: string;
}
