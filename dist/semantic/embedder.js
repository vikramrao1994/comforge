/**
 * The embedding provider boundary. The package ships no provider: a host supplies an
 * `Embedder` for whatever service it has authorized, and only index-derived section text
 * (allowlisted and redacted) or the search query itself is ever passed to it.
 */
/** Carries the failure class and HTTP status, never a response body. */
export class EmbeddingProviderError extends Error {
    reason;
    status;
    constructor(reason, status = null) {
        super(`embedding provider ${reason}${status ? ` (${status})` : ""}`);
        this.name = "EmbeddingProviderError";
        this.reason = reason;
        this.status = status;
    }
}
