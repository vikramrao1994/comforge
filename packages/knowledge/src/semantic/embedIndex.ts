/**
 * Incremental embedding of an index snapshot into a vector store: only chunks whose
 * content-addressed key is absent are sent, and keys no current chunk produces are deleted.
 *
 * Spend is bounded before any call: the run's estimated cost (characters / 4 at list price)
 * must fit the budget, or nothing is sent. Requests are sequential and packed under the
 * endpoint's per-request limits; a rate-limited request waits and retries a bounded number of
 * times, and every other provider error stops the run. Batches already written stay, so a
 * rerun resumes where it stopped.
 */
import type { KnowledgeDatabase as Database } from "../sqlite.ts";
import { listEmbeddableSections } from "../store/queries.ts";
import type { VectorStore } from "../store/vectorStore.ts";
import { buildSectionChunks, type SectionChunk } from "./chunks.ts";
import {
  CHARS_PER_TOKEN_ESTIMATE,
  DEFAULT_EMBED_BUDGET_USD,
  EMBEDDING_USD_PER_MTOK,
  MAX_INPUTS_PER_REQUEST,
  MAX_RATE_LIMIT_RETRIES,
  MAX_TOKENS_PER_REQUEST,
  RATE_LIMIT_BACKOFF_MS,
} from "./config.ts";
import { type Embedder, EmbeddingProviderError } from "./embedder.ts";
import { encodeVector, shortenAndNormalize } from "./vectorCodec.ts";

export interface EmbedPlan {
  chunks: number;
  present: number;
  missing: number;
  estimatedTokens: number;
  estimatedUsd: number;
}

export interface EmbedResult extends EmbedPlan {
  embedded: number;
  requests: number;
  rateLimitRetries: number;
  removedOrphans: number;
  durationMs: number;
}

export class EmbedBudgetExceededError extends Error {
  readonly plan: EmbedPlan;
  readonly budgetUsd: number;
  constructor(plan: EmbedPlan, budgetUsd: number) {
    super(
      `embedding estimate $${plan.estimatedUsd.toFixed(4)} exceeds the budget $${budgetUsd.toFixed(2)}`,
    );
    this.name = "EmbedBudgetExceededError";
    this.plan = plan;
    this.budgetUsd = budgetUsd;
  }
}

const tokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN_ESTIMATE);

function missingChunks(db: Database, store: VectorStore) {
  const chunks = buildSectionChunks(listEmbeddableSections(db), store.format);
  const byKey = new Map<string, SectionChunk>();
  for (const c of chunks) if (!store.has(c.key)) byKey.set(c.key, c);
  return { chunks, missing: [...byKey.values()] };
}

export function planEmbedding(db: Database, store: VectorStore): EmbedPlan {
  const { chunks, missing } = missingChunks(db, store);
  const estimatedTokens = missing.reduce((s, c) => s + tokens(c.text), 0);
  const missingKeys = new Set(missing.map((c) => c.key));
  return {
    chunks: chunks.length,
    present: chunks.filter((c) => !missingKeys.has(c.key)).length,
    missing: missing.length,
    estimatedTokens,
    estimatedUsd: (estimatedTokens / 1e6) * EMBEDDING_USD_PER_MTOK,
  };
}

export async function embedIndex(
  db: Database,
  store: VectorStore,
  embedder: Embedder,
  options: {
    budgetUsd?: number;
    sleep?: (ms: number) => Promise<void>;
    onBatch?: (done: number, total: number) => void;
  } = {},
): Promise<EmbedResult> {
  const started = performance.now();
  const budgetUsd = options.budgetUsd ?? DEFAULT_EMBED_BUDGET_USD;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  if (embedder.dimensions !== store.format.dimensions)
    throw new Error("embedder dimensions do not match the vector store format");
  const { chunks, missing } = missingChunks(db, store);
  const plan = planEmbedding(db, store);
  if (plan.estimatedUsd > budgetUsd) throw new EmbedBudgetExceededError(plan, budgetUsd);

  const groups: SectionChunk[][] = [];
  let group: SectionChunk[] = [];
  let groupTokens = 0;
  for (const c of missing) {
    const t = tokens(c.text);
    if (
      group.length &&
      (groupTokens + t > MAX_TOKENS_PER_REQUEST || group.length >= MAX_INPUTS_PER_REQUEST)
    ) {
      groups.push(group);
      group = [];
      groupTokens = 0;
    }
    group.push(c);
    groupTokens += t;
  }
  if (group.length) groups.push(group);

  let embedded = 0;
  let requests = 0;
  let rateLimitRetries = 0;
  for (const g of groups) {
    let vectors: Float32Array[] | null = null;
    for (let attempt = 0; !vectors; attempt++) {
      try {
        requests += 1;
        vectors = await embedder.embed(g.map((c) => c.text));
      } catch (err) {
        const limited = err instanceof EmbeddingProviderError && err.reason === "rate_limited";
        if (!limited || attempt >= MAX_RATE_LIMIT_RETRIES) throw err;
        rateLimitRetries += 1;
        await sleep(RATE_LIMIT_BACKOFF_MS);
      }
    }
    store.put(
      g.map((c, i) => ({
        key: c.key,
        bytes: encodeVector(
          shortenAndNormalize(vectors?.[i] as Float32Array, store.format.dimensions),
          store.format.encoding,
        ),
      })),
    );
    embedded += g.length;
    options.onBatch?.(embedded, missing.length);
  }
  const removedOrphans = store.removeOrphans(new Set(chunks.map((c) => c.key)));
  return {
    ...plan,
    embedded,
    requests,
    rateLimitRetries,
    removedOrphans,
    durationMs: Math.round(performance.now() - started),
  };
}
