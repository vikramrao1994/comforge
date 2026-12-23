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
export type ObservedUsage = z.infer<typeof ObservedUsageSchema>;

export const unavailableUsage = (reason: string): ObservedUsage => ({
  models: [],
  completeness: "unavailable",
  reason,
});

const count = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined;
const model = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/#[\]-]{0,79}$/.test(v);

function* jsonLines(text: string): Generator<Record<string, unknown>> {
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    try {
      const v = JSON.parse(line);
      if (v !== null && typeof v === "object") yield v as Record<string, unknown>;
    } catch {
      // A line cut by the output bound.
    }
  }
}

type Fields = Pick<ObservedUsage, "input" | "output" | "cacheRead" | "cacheWrite" | "reasoning">;
const defined = (f: Fields): Fields =>
  Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as Fields;
const add = (a: Fields, b: Fields): Fields => {
  const out: Record<string, number> = { ...(a as Record<string, number>) };
  for (const [k, v] of Object.entries(b)) if (v !== undefined) out[k] = (out[k] ?? 0) + v;
  return out as Fields;
};

const claudeFields = (u: Record<string, unknown>): Fields =>
  defined({
    input: count(u.input_tokens),
    output: count(u.output_tokens),
    cacheRead: count(u.cache_read_input_tokens),
    cacheWrite: count(u.cache_creation_input_tokens),
  });

/**
 * Claude Code: the result envelope states the whole run. Without one (an interrupted stream), the
 * assistant messages are summed once per message id, which is a lower bound.
 */
export function claudeUsage(stdout: string): ObservedUsage {
  const events = [...jsonLines(stdout)];
  if (events.length === 0)
    try {
      const whole = JSON.parse(stdout);
      if (whole !== null && typeof whole === "object") events.push(whole);
    } catch {
      return unavailableUsage("no usage in the output");
    }
  const result = [...events].reverse().find((e) => e.type === "result" && e.usage);
  if (result) {
    const used = Object.entries((result.modelUsage as Record<string, unknown>) ?? {});
    const models = used.map(([m]) => m).filter(model);
    // Per model where it is given (subagents included), else the session's own usage.
    const total = used.reduce<Fields>((sum, [, v]) => {
      const u = (v ?? {}) as Record<string, unknown>;
      return add(
        sum,
        defined({
          input: count(u.inputTokens),
          output: count(u.outputTokens),
          cacheRead: count(u.cacheReadInputTokens),
          cacheWrite: count(u.cacheCreationInputTokens),
        }),
      );
    }, {});
    return {
      ...(Object.keys(total).length > 0
        ? total
        : claudeFields(result.usage as Record<string, unknown>)),
      models: models.slice(0, 8),
      completeness: "complete",
    };
  }
  const byMessage = new Map<string, Fields>();
  const models = new Set<string>();
  for (const e of events) {
    const m = e.message as { id?: unknown; model?: unknown; usage?: unknown } | undefined;
    if (e.type !== "assistant" || typeof m?.id !== "string" || !m.usage) continue;
    byMessage.set(m.id, claudeFields(m.usage as Record<string, unknown>));
    if (model(m.model)) models.add(m.model);
  }
  if (byMessage.size === 0) return unavailableUsage("the run ended before it reported its usage");
  return {
    ...[...byMessage.values()].reduce(add, {}),
    models: [...models].slice(0, 8),
    completeness: "lower-bound",
    reason: "the run was interrupted",
  };
}

/** Codex: `turn.completed` states a turn. A turn that started and did not complete is not counted. */
export function codexUsage(stdout: string): ObservedUsage {
  let total: Fields = {};
  let started = 0;
  let completed = 0;
  for (const e of jsonLines(stdout)) {
    if (e.type === "turn.started") started++;
    if (e.type !== "turn.completed" || !e.usage) continue;
    completed++;
    const u = e.usage as Record<string, unknown>;
    const cached = count(u.cached_input_tokens);
    const all = count(u.input_tokens);
    total = add(
      total,
      defined({
        // Its input count includes the cached part: kept apart, so nothing is counted twice.
        input: all === undefined ? undefined : Math.max(0, all - (cached ?? 0)),
        cacheRead: cached,
        output: count(u.output_tokens),
        reasoning: count(u.reasoning_output_tokens),
      }),
    );
  }
  if (completed === 0) return unavailableUsage("no turn completed");
  return {
    ...total,
    models: [],
    ...(started > completed
      ? { completeness: "lower-bound" as const, reason: "a turn did not complete" }
      : { completeness: "complete" as const }),
  };
}

/**
 * OpenCode: each finished step states its tokens; a step repeated by id is counted once. Its
 * `output` is the visible text only, with reasoning beside it: added here, so that reasoning is part
 * of output for every client.
 */
export function opencodeUsage(stdout: string): ObservedUsage {
  const steps = new Map<string, Fields>();
  let last = "";
  for (const e of jsonLines(stdout)) {
    const part = e.part as Record<string, unknown> | undefined;
    if (!part) continue;
    last = String(part.type ?? "");
    if (part.type !== "step-finish" || !part.tokens) continue;
    const t = part.tokens as Record<string, unknown>;
    const cache = (t.cache ?? {}) as Record<string, unknown>;
    const visible = count(t.output);
    const reasoning = count(t.reasoning);
    steps.set(
      typeof part.id === "string" ? part.id : `#${steps.size}`,
      defined({
        input: count(t.input),
        output:
          visible === undefined && reasoning === undefined
            ? undefined
            : (visible ?? 0) + (reasoning ?? 0),
        reasoning,
        cacheRead: count(cache.read),
        cacheWrite: count(cache.write),
      }),
    );
  }
  if (steps.size === 0) return unavailableUsage("no step finished");
  return {
    ...[...steps.values()].reduce(add, {}),
    models: [],
    ...(last === "step-finish"
      ? { completeness: "complete" as const }
      : { completeness: "lower-bound" as const, reason: "a step did not finish" }),
  };
}

/** What a run ended early can claim at most. */
export const asInterrupted = (u: ObservedUsage, reason: string): ObservedUsage =>
  u.completeness === "complete" ? { ...u, completeness: "lower-bound", reason } : u;

/** Every token a run was billed or metered for: reasoning is inside output, so not added. */
export const totalTokens = (u: ObservedUsage): number =>
  (u.input ?? 0) + (u.output ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);

export const ESTIMATE_SCHEMA = "comforge-token-estimate/v1";
export const MIN_SAMPLES = 5;
export const SAMPLE_WINDOW_DAYS = 90;

/** One past launch, as identifiers and counts. */
export interface UsageSample {
  repositoryId: number;
  client: string;
  /** The model that was asked for (null: the account's default). */
  model: string | null;
  kind: "initial" | "revision";
  /** `first` or `continuation`: a continued launch starts from work that exists. */
  checkpoint: "first" | "continuation";
  endedAt: string;
  usage: ObservedUsage;
}

export interface TokenEstimate {
  schema: typeof ESTIMATE_SCHEMA;
  modelId: string | null;
  initialContext: { low: number; high: number; method: "tokenizer" | "approximation" } | null;
  expectedTotal: {
    p50: number;
    p90: number;
    sampleCount: number;
    /** Of them, how many were cut short. The forecast is the same however far they would have gone. */
    lowerBounds: number;
    window: string;
    method: string;
    confidence: "low" | "medium";
  } | null;
  /** Why there is no forecast. */
  unavailable: string | null;
  observed: ObservedUsage | null;
  assumptions: string[];
  generatedAt: string;
}

/** Nearest-rank percentile of a sorted, non-empty list. */
const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] as number;

/**
 * A percentile where some totals are only lower bounds. It is one number when it is the same
 * whether those launches used no more than was seen or any amount more; otherwise it is not known.
 */
function boundedPercentile(samples: readonly UsageSample[], p: number): number | null {
  const at = (cutShort: (total: number) => number) =>
    percentile(
      samples
        .map(({ usage: u }) =>
          u.completeness === "lower-bound" ? cutShort(totalTokens(u)) : totalTokens(u),
        )
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      p,
    );
  const least = at((total) => total);
  return least === at(() => Number.POSITIVE_INFINITY) ? least : null;
}

/** Two and a half to four characters per token covers English prose and code; it is a range. */
export function approximateTokens(characters: number): { low: number; high: number } {
  return { low: Math.floor(characters / 4), high: Math.ceil(characters / 2.5) };
}

export function estimateTokens(input: {
  /** Characters of the text the launch is given; null when it could not be read. */
  characters: number | null;
  modelId: string | null;
  like: Omit<UsageSample, "usage" | "endedAt">;
  samples: readonly UsageSample[];
  observed?: ObservedUsage | null;
  now: number;
}): TokenEstimate {
  const since = input.now - SAMPLE_WINDOW_DAYS * 86_400_000;
  const like = input.samples.filter(
    (s) =>
      s.repositoryId === input.like.repositoryId &&
      s.client === input.like.client &&
      s.model === input.like.model &&
      s.kind === input.like.kind &&
      s.checkpoint === input.like.checkpoint &&
      s.usage.completeness !== "unavailable" &&
      Date.parse(s.endedAt) >= since,
  );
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
    initialContext:
      input.characters === null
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
