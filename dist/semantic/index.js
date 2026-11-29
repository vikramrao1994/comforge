/** Optional hybrid retrieval: interfaces a host implements, and the deterministic math. */
export { exportVectorStore, openReadonlyVectorStore, openWritableVectorStore, STORE_SCHEMA_VERSION, VectorStoreUnavailableError, } from "../store/vectorStore.js";
export { BUNDLE_VECTORS_FILE_NAME, buildBundleVectors, bundleSemantic, bundleVectorsFileFor, } from "./bundleVectors.js";
export { buildSectionChunks, chunkKey, STORED_FORMAT, } from "./chunks.js";
export * from "./config.js";
export { EmbeddingProviderError } from "./embedder.js";
export { EmbedBudgetExceededError, embedIndex, planEmbedding, } from "./embedIndex.js";
export { hybridSearchIndex, } from "./hybridSearch.js";
export { createQueryEmbedder } from "./queryEmbedder.js";
export { loadSemanticIndex } from "./semanticIndex.js";
export { decodeVector, encodeVector, fuseRanks, shortenAndNormalize } from "./vectorCodec.js";
