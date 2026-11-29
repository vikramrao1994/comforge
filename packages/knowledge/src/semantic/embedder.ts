/**
 * The embedding provider boundary. The package ships no provider: a host supplies an
 * `Embedder` for whatever service it has authorized, and only index-derived section text
 * (allowlisted and redacted) or the search query itself is ever passed to it.
 */

export interface Embedder {
  readonly model: string;
  readonly dimensions: number;
  /** One vector per input, in input order. Throws `EmbeddingProviderError` on any failure. */
  embed(inputs: readonly string[], options?: { timeoutMs?: number }): Promise<Float32Array[]>;
}

export type EmbeddingFailure =
  | "not_configured"
  | "rate_limited"
  | "http"
  | "timeout"
  | "network"
  | "contract";

/** Carries the failure class and HTTP status, never a response body. */
export class EmbeddingProviderError extends Error {
  readonly reason: EmbeddingFailure;
  readonly status: number | null;
  constructor(reason: EmbeddingFailure, status: number | null = null) {
    super(`embedding provider ${reason}${status ? ` (${status})` : ""}`);
    this.name = "EmbeddingProviderError";
    this.reason = reason;
    this.status = status;
  }
}
