/** Optional hybrid retrieval: interfaces a host implements, and the deterministic math. */

export {
  exportVectorStore,
  openReadonlyVectorStore,
  openWritableVectorStore,
  STORE_SCHEMA_VERSION,
  type VectorStore,
  VectorStoreUnavailableError,
} from "../store/vectorStore.ts";
export {
  BUNDLE_VECTORS_FILE_NAME,
  type BundleVectorsManifest,
  buildBundleVectors,
  bundleSemantic,
  bundleVectorsFileFor,
} from "./bundleVectors.ts";
export {
  buildSectionChunks,
  chunkKey,
  type SectionChunk,
  STORED_FORMAT,
  type VectorFormat,
} from "./chunks.ts";
export * from "./config.ts";
export { type Embedder, type EmbeddingFailure, EmbeddingProviderError } from "./embedder.ts";
export {
  EmbedBudgetExceededError,
  type EmbedPlan,
  type EmbedResult,
  embedIndex,
  planEmbedding,
} from "./embedIndex.ts";
export {
  type HybridDependencies,
  type HybridMode,
  hybridSearchIndex,
  type QueryEmbedder,
} from "./hybridSearch.ts";
export { createQueryEmbedder } from "./queryEmbedder.ts";
export { loadSemanticIndex, type SemanticIndex } from "./semanticIndex.ts";
export { decodeVector, encodeVector, fuseRanks, shortenAndNormalize } from "./vectorCodec.ts";
