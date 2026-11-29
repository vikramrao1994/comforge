/**
 * Cost: none — arithmetic over stated prices and stated assumptions
 *
 * The itemized API-equivalent cost plan. Runs use the owner's subscription, so these are not
 * charges: they size the work in list-price terms. Two numbers per item, never mixed:
 * - a ceiling estimate: every run at the protocol's planning token ceilings (not enforced:
 *   the client has no token cap; see protocol.json environment.limits);
 * - a planning figure from an explicitly stated per-run token profile, an assumption until
 *   the pilot measures it. Neither is a measurement. Embedding costs are real provider
 *   charges and are listed separately.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

export interface ModelPrices {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheRead: number;
}
export interface TokenProfile {
  uncachedInput: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

const PROTOCOL = JSON.parse(readFileSync(path.join(import.meta.dir, "protocol.json"), "utf8")) as {
  cost: { prices: Record<string, ModelPrices>; embedding: { usdPerMTok: number } };
  environment: { planningCeilings: { inputTokensPerRun: number; outputTokensPerRun: number } };
};
export const PRICES = PROTOCOL.cost.prices;
export const CEILINGS = PROTOCOL.environment.planningCeilings;

/**
 * ASSUMPTION, not a measurement: a mid-sized agent session on these small fixtures. Replaced by
 * the pilot's measured medians before any confirmatory budget is requested.
 */
export const ASSUMED_PROFILE: TokenProfile = {
  uncachedInput: 20_000,
  cacheWrite: 40_000,
  cacheRead: 250_000,
  output: 8_000,
};

const usd = (n: number) => Math.round(n * 1e6) / 1e6;
/** Worst case for one run: all input billed at the dearer of uncached input and cache write. */
export function perRunCeilingUsd(p: ModelPrices, c = CEILINGS) {
  return usd(
    (c.inputTokensPerRun * Math.max(p.input, p.cacheWrite5m) + c.outputTokensPerRun * p.output) /
      1e6,
  );
}
export function profileUsd(p: ModelPrices, t: TokenProfile = ASSUMED_PROFILE) {
  return usd(
    (t.uncachedInput * p.input +
      t.cacheWrite * p.cacheWrite5m +
      t.cacheRead * p.cacheRead +
      t.output * p.output) /
      1e6,
  );
}

/** Embedding cost of one E run: the corpus indexed once, plus the queries (both approximate tokens). */
export function embeddingUsdPerRun(corpusChars: number, queries = 20, queryTokens = 40) {
  const tokens = Math.ceil(corpusChars / 4) + queries * queryTokens;
  return {
    approximateTokens: tokens,
    usd: usd((tokens * PROTOCOL.cost.embedding.usdPerMTok) / 1e6),
  };
}

export interface PlanItem {
  arm: string;
  task: string;
  repos: number;
  repetitions: number;
  runs: number;
}

export function costPlan(o: {
  model: string;
  items: PlanItem[];
  corpusChars: number;
  label: string;
}) {
  const p = PRICES[o.model];
  if (!p) throw new Error(`no stated prices for ${o.model}`);
  const ceiling = perRunCeilingUsd(p);
  const planning = profileUsd(p);
  const embed = embeddingUsdPerRun(o.corpusChars);
  const rows = o.items.map((i) => {
    const e = i.arm === "E-hybrid" ? embed.usd * i.runs : 0;
    return {
      ...i,
      capUsd: usd(i.runs * ceiling + e),
      planningUsd: usd(i.runs * planning + e),
      embeddingUsd: usd(e),
    };
  });
  const sum = (k: "capUsd" | "planningUsd" | "embeddingUsd" | "runs") =>
    usd(rows.reduce((a, r) => a + r[k], 0));
  return {
    label: o.label,
    model: o.model,
    prices: p,
    pricesSource: "protocol.json cost.pricesSource (to reconfirm at authorization)",
    ceilings: CEILINGS,
    perRunCeilingUsd: ceiling,
    assumedProfile: ASSUMED_PROFILE,
    assumedProfileStatus: "assumption, not a measurement; the paid pilot replaces it",
    perRunPlanningUsd: planning,
    embeddingPerHybridRun: embed,
    rows,
    totals: {
      runs: sum("runs"),
      capUsd: sum("capUsd"),
      planningUsd: sum("planningUsd"),
      embeddingUsd: sum("embeddingUsd"),
    },
    basis:
      "API-equivalent estimates from list prices; under a subscription no per-run charge exists, and quota impact is not modelled",
    retries: "none planned: a failed or timed-out run is a result, not retried; its cost is booked",
  };
}
