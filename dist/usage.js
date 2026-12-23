import { z } from "zod";
/**
 * 0.9.0 (issue #216, R2): what a launch used, as its client reported it, and what one like it may
 * use. Three numbers that are never mixed: the starting context (estimated from text), a forecast
 * (only from comparable past launches) and the observed usage. None is a subscription's quota, a
 * price or a limit. No model text is kept: counts and model names only.
 */
const Count = z.number().int().min(0).max(1e12);
export const ObservedUsageSchema = z
    .object({
    /** Input that was not read from or written to the cache. */
    input: Count.optional(),
    output: Count.optional(),
    cacheRead: Count.optional(),
    cacheWrite: Count.optional(),
    /** Part of `output` where the client says so; never added to it. */
    reasoning: Count.optional(),
    /** The models the client says it used (which may not be the one asked for). */
    models: z.array(z.string().max(80)).max(8).default([]),
    completeness: z.enum(["complete", "lower-bound", "unavailable"]),
    reason: z.string().max(120).optional(),
})
    .strict();
export const unavailableUsage = (reason) => ({
    models: [],
    completeness: "unavailable",
    reason,
});
const count = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined;
const model = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/#[\]-]{0,79}$/.test(v);
function* jsonLines(text) {
    for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith("{"))
            continue;
        try {
            const v = JSON.parse(line);
            if (v !== null && typeof v === "object")
                yield v;
        }
        catch {
            // A line cut by the output bound.
        }
    }
}
const defined = (f) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined));
const add = (a, b) => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b))
        if (v !== undefined)
            out[k] = (out[k] ?? 0) + v;
    return out;
};
const claudeFields = (u) => defined({
    input: count(u.input_tokens),
    output: count(u.output_tokens),
    cacheRead: count(u.cache_read_input_tokens),
    cacheWrite: count(u.cache_creation_input_tokens),
});
/**
 * Claude Code: the result envelope states the whole run. Without one (an interrupted stream), the
 * assistant messages are summed once per message id, which is a lower bound.
 */
export function claudeUsage(stdout) {
    const events = [...jsonLines(stdout)];
    if (events.length === 0)
        try {
            const whole = JSON.parse(stdout);
            if (whole !== null && typeof whole === "object")
                events.push(whole);
        }
        catch {
            return unavailableUsage("no usage in the output");
        }
    const result = [...events].reverse().find((e) => e.type === "result" && e.usage);
    if (result) {
        const used = Object.entries(result.modelUsage ?? {});
        const models = used.map(([m]) => m).filter(model);
        // Per model where it is given (subagents included), else the session's own usage.
        const total = used.reduce((sum, [, v]) => {
            const u = (v ?? {});
            return add(sum, defined({
                input: count(u.inputTokens),
                output: count(u.outputTokens),
                cacheRead: count(u.cacheReadInputTokens),
                cacheWrite: count(u.cacheCreationInputTokens),
            }));
        }, {});
        return {
            ...(Object.keys(total).length > 0
                ? total
                : claudeFields(result.usage)),
            models: models.slice(0, 8),
            completeness: "complete",
        };
    }
    const byMessage = new Map();
    const models = new Set();
    for (const e of events) {
        const m = e.message;
        if (e.type !== "assistant" || typeof m?.id !== "string" || !m.usage)
            continue;
        byMessage.set(m.id, claudeFields(m.usage));
        if (model(m.model))
            models.add(m.model);
    }
    if (byMessage.size === 0)
        return unavailableUsage("the run ended before it reported its usage");
    return {
        ...[...byMessage.values()].reduce(add, {}),
        models: [...models].slice(0, 8),
        completeness: "lower-bound",
        reason: "the run was interrupted",
    };
}
/** Codex: `turn.completed` states a turn. A turn that started and did not complete is not counted. */
export function codexUsage(stdout) {
    let total = {};
    let started = 0;
    let completed = 0;
    for (const e of jsonLines(stdout)) {
        if (e.type === "turn.started")
            started++;
        if (e.type !== "turn.completed" || !e.usage)
            continue;
        completed++;
        const u = e.usage;
        const cached = count(u.cached_input_tokens);
        const all = count(u.input_tokens);
        total = add(total, defined({
            // Its input count includes the cached part: kept apart, so nothing is counted twice.
            input: all === undefined ? undefined : Math.max(0, all - (cached ?? 0)),
            cacheRead: cached,
            output: count(u.output_tokens),
            reasoning: count(u.reasoning_output_tokens),
        }));
    }
    if (completed === 0)
        return unavailableUsage("no turn completed");
    return {
        ...total,
        models: [],
        ...(started > completed
            ? { completeness: "lower-bound", reason: "a turn did not complete" }
            : { completeness: "complete" }),
    };
}
/**
 * OpenCode: each finished step states its tokens; a step repeated by id is counted once. Its
 * `output` is the visible text only, with reasoning beside it: added here, so that reasoning is part
 * of output for every client.
 */
export function opencodeUsage(stdout) {
    const steps = new Map();
    let last = "";
    for (const e of jsonLines(stdout)) {
        const part = e.part;
        if (!part)
            continue;
        last = String(part.type ?? "");
        if (part.type !== "step-finish" || !part.tokens)
            continue;
        const t = part.tokens;
        const cache = (t.cache ?? {});
        const visible = count(t.output);
        const reasoning = count(t.reasoning);
        steps.set(typeof part.id === "string" ? part.id : `#${steps.size}`, defined({
            input: count(t.input),
            output: visible === undefined && reasoning === undefined
                ? undefined
                : (visible ?? 0) + (reasoning ?? 0),
            reasoning,
            cacheRead: count(cache.read),
            cacheWrite: count(cache.write),
        }));
    }
    if (steps.size === 0)
        return unavailableUsage("no step finished");
    return {
        ...[...steps.values()].reduce(add, {}),
        models: [],
        ...(last === "step-finish"
            ? { completeness: "complete" }
            : { completeness: "lower-bound", reason: "a step did not finish" }),
    };
}
/** What a run ended early can claim at most. */
export const asInterrupted = (u, reason) => u.completeness === "complete" ? { ...u, completeness: "lower-bound", reason } : u;
/** Every token a run was billed or metered for: reasoning is inside output, so not added. */
export const totalTokens = (u) => (u.input ?? 0) + (u.output ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
export const ESTIMATE_SCHEMA = "comforge-token-estimate/v1";
export const MIN_SAMPLES = 5;
export const SAMPLE_WINDOW_DAYS = 90;
/** Nearest-rank percentile of a sorted, non-empty list. */
const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
/**
 * A percentile where some totals are only lower bounds. It is one number when it is the same
 * whether those launches used no more than was seen or any amount more; otherwise it is not known.
 */
function boundedPercentile(samples, p) {
    const at = (cutShort) => percentile(samples
        .map(({ usage: u }) => u.completeness === "lower-bound" ? cutShort(totalTokens(u)) : totalTokens(u))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), p);
    const least = at((total) => total);
    return least === at(() => Number.POSITIVE_INFINITY) ? least : null;
}
/** Two and a half to four characters per token covers English prose and code; it is a range. */
export function approximateTokens(characters) {
    return { low: Math.floor(characters / 4), high: Math.ceil(characters / 2.5) };
}
export function estimateTokens(input) {
    const since = input.now - SAMPLE_WINDOW_DAYS * 86_400_000;
    const like = input.samples.filter((s) => s.repositoryId === input.like.repositoryId &&
        s.client === input.like.client &&
        s.model === input.like.model &&
        s.kind === input.like.kind &&
        s.checkpoint === input.like.checkpoint &&
        s.usage.completeness !== "unavailable" &&
        Date.parse(s.endedAt) >= since);
    const lowerBounds = like.filter((s) => s.usage.completeness === "lower-bound").length;
    const complete = like.length - lowerBounds;
    const enough = complete >= MIN_SAMPLES;
    const p50 = enough ? boundedPercentile(like, 0.5) : null;
    const p90 = enough ? boundedPercentile(like, 0.9) : null;
    const known = p50 !== null && p90 !== null;
    const cut = lowerBounds > 0 ? `; ${lowerBounds} more cut short, so only a lower bound` : "";
    return {
        schema: ESTIMATE_SCHEMA,
        modelId: input.modelId,
        initialContext: input.characters === null
            ? null
            : { ...approximateTokens(input.characters), method: "approximation" },
        expectedTotal: known
            ? {
                p50,
                p90,
                sampleCount: like.length,
                lowerBounds,
                window: `${SAMPLE_WINDOW_DAYS} days`,
                method: "nearest-rank percentiles of past launches, failed ones included",
                confidence: like.length >= 20 && lowerBounds === 0 ? "medium" : "low",
            }
            : null,
        unavailable: known
            ? null
            : enough
                ? `${lowerBounds} of ${like.length} comparable launches were cut short, and how far they would have gone changes the answer`
                : `${complete} comparable complete launch${complete === 1 ? "" : "es"} in ${SAMPLE_WINDOW_DAYS} days; ${MIN_SAMPLES} are needed${cut}`,
        observed: input.observed ?? null,
        assumptions: [
            "The starting context is estimated from the text the dispatcher gives the agent, at 2.5 to 4 characters per token. No tokenizer of the model is used.",
            "The client's own system prompt, tool definitions and the files the agent reads are not in it.",
            "An expected total counts input, output and cache tokens of comparable launches: the same repository, client, requested model, kind of work and starting point.",
            "Tokens are not a price, and not a share of a subscription's limit.",
        ],
        generatedAt: new Date(input.now).toISOString(),
    };
}
