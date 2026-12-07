// The integration code: an adapter for the embedding provider you choose. The package never
// picks, configures or calls a provider; it calls the `Embedder` you pass. This example defines
// a real adapter for an OpenAI-compatible endpoint but never calls it (see main.ts): CI runs
// offline with the stand-in in fixture.ts.
// #region adapter
import { type Embedder, EmbeddingProviderError } from "@comforge/knowledge/semantic";

export interface ProviderConfig {
  url: string; // e.g. https://api.openai.com/v1/embeddings
  apiKey: string; // from the environment or a secret store, never from the repository
}

/** `text-embedding-3-small` at 1536 dimensions: the stored vector format of 0.1.x. */
export function providerEmbedder({ url, apiKey }: ProviderConfig): Embedder {
  const model = "text-embedding-3-small";
  const dimensions = 1536;
  return {
    model,
    dimensions,
    async embed(inputs, options) {
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model, input: inputs, dimensions }),
          signal: AbortSignal.timeout(options?.timeoutMs ?? 30_000),
        });
      } catch (e) {
        throw new EmbeddingProviderError(
          (e as Error).name === "TimeoutError" ? "timeout" : "network",
        );
      }
      if (response.status === 429) throw new EmbeddingProviderError("rate_limited", 429);
      if (!response.ok) throw new EmbeddingProviderError("http", response.status);
      const body = (await response.json()) as { data?: { embedding: number[] }[] };
      if (!Array.isArray(body.data) || body.data.length !== inputs.length)
        throw new EmbeddingProviderError("contract"); // never echo the response body
      return body.data.map((d) => Float32Array.from(d.embedding));
    },
  };
}
// #endregion adapter
