import { QUERY_EMBEDDING_TIMEOUT_MS, QUERY_EMBEDDINGS_PER_MINUTE } from "./config.js";
/**
 * Bounded query embedding: a timeout per call and a sliding one-minute cap per process.
 * Every failure — not configured, timeout, HTTP error, contract violation, cap — is null,
 * which the hybrid search turns into the exact lexical result.
 */
export function createQueryEmbedder(embedder, options = {}) {
    const timeoutMs = options.timeoutMs ?? QUERY_EMBEDDING_TIMEOUT_MS;
    const perMinute = options.perMinute ?? QUERY_EMBEDDINGS_PER_MINUTE;
    const now = options.now ?? Date.now;
    const recent = [];
    return async (query) => {
        if (!embedder)
            return null;
        const t = now();
        while (recent.length && t - (recent[0] ?? 0) >= 60_000)
            recent.shift();
        if (recent.length >= perMinute)
            return null;
        recent.push(t);
        try {
            const [vector] = await embedder.embed([query], { timeoutMs });
            return vector ?? null;
        }
        catch {
            return null;
        }
    };
}
