import { listEmbeddableSections } from "../store/queries.js";
import { buildSectionChunks } from "./chunks.js";
import { CHARS_PER_TOKEN_ESTIMATE, DEFAULT_EMBED_BUDGET_USD, EMBEDDING_USD_PER_MTOK, MAX_INPUTS_PER_REQUEST, MAX_RATE_LIMIT_RETRIES, MAX_TOKENS_PER_REQUEST, RATE_LIMIT_BACKOFF_MS, } from "./config.js";
import { EmbeddingProviderError } from "./embedder.js";
import { encodeVector, shortenAndNormalize } from "./vectorCodec.js";
export class EmbedBudgetExceededError extends Error {
    plan;
    budgetUsd;
    constructor(plan, budgetUsd) {
        super(`embedding estimate $${plan.estimatedUsd.toFixed(4)} exceeds the budget $${budgetUsd.toFixed(2)}`);
        this.name = "EmbedBudgetExceededError";
        this.plan = plan;
        this.budgetUsd = budgetUsd;
    }
}
const tokens = (text) => Math.ceil(text.length / CHARS_PER_TOKEN_ESTIMATE);
function missingChunks(db, store) {
    const chunks = buildSectionChunks(listEmbeddableSections(db), store.format);
    const byKey = new Map();
    for (const c of chunks)
        if (!store.has(c.key))
            byKey.set(c.key, c);
    return { chunks, missing: [...byKey.values()] };
}
export function planEmbedding(db, store) {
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
export async function embedIndex(db, store, embedder, options = {}) {
    const started = performance.now();
    const budgetUsd = options.budgetUsd ?? DEFAULT_EMBED_BUDGET_USD;
    const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    if (embedder.dimensions !== store.format.dimensions)
        throw new Error("embedder dimensions do not match the vector store format");
    const { chunks, missing } = missingChunks(db, store);
    const plan = planEmbedding(db, store);
    if (plan.estimatedUsd > budgetUsd)
        throw new EmbedBudgetExceededError(plan, budgetUsd);
    const groups = [];
    let group = [];
    let groupTokens = 0;
    for (const c of missing) {
        const t = tokens(c.text);
        if (group.length &&
            (groupTokens + t > MAX_TOKENS_PER_REQUEST || group.length >= MAX_INPUTS_PER_REQUEST)) {
            groups.push(group);
            group = [];
            groupTokens = 0;
        }
        group.push(c);
        groupTokens += t;
    }
    if (group.length)
        groups.push(group);
    let embedded = 0;
    let requests = 0;
    let rateLimitRetries = 0;
    for (const g of groups) {
        let vectors = null;
        for (let attempt = 0; !vectors; attempt++) {
            try {
                requests += 1;
                vectors = await embedder.embed(g.map((c) => c.text));
            }
            catch (err) {
                const limited = err instanceof EmbeddingProviderError && err.reason === "rate_limited";
                if (!limited || attempt >= MAX_RATE_LIMIT_RETRIES)
                    throw err;
                rateLimitRetries += 1;
                await sleep(RATE_LIMIT_BACKOFF_MS);
            }
        }
        store.put(g.map((c, i) => ({
            key: c.key,
            bytes: encodeVector(shortenAndNormalize(vectors?.[i], store.format.dimensions), store.format.encoding),
        })));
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
