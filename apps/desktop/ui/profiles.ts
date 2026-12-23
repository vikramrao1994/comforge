/**
 * The model, effort and token limits of one launch, and what it may use (issue #216, R2), as the
 * engine reports them. Pure. Nothing here is a price, a quota or a promise: an account's access to
 * a model is not known before a run, and a forecast exists only from comparable launches.
 */
import { compactTokens } from "./audits.ts";

export interface ClientOptions {
  client: string;
  title: string;
  model: {
    selection: "supported" | "unsupported";
    default: string | null;
    policy: "pinned" | "list" | "any";
    allowed: string[];
    aliases: string[];
    access: "unknown";
  };
  efforts: string[];
  budget: Record<"maxOutputTokens" | "maxThinkingTokens", "advisory-per-response" | "unsupported">;
}
export interface Observed {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
  models: string[];
  completeness: "complete" | "lower-bound" | "unavailable";
  reason?: string;
}
export interface Estimate {
  modelId: string | null;
  initialContext: { low: number; high: number; method: string } | null;
  expectedTotal: {
    p50: number;
    p90: number;
    sampleCount: number;
    lowerBounds: number;
    window: string;
    confidence: string;
  } | null;
  unavailable: string | null;
  assumptions: string[];
}
export interface Choice {
  model: string;
  effort: string;
  maxOutputTokens: number;
}
/** The select's word for "do not choose": an empty value is not allowed in one. */
export const DEFAULT = "default";
export const NO_CHOICE: Choice = { model: DEFAULT, effort: DEFAULT, maxOutputTokens: 0 };

export function modelItems(o: ClientOptions): { label: string; value: string }[] {
  const first = {
    label: o.model.default ? `Configured default (${o.model.default})` : "Account default",
    value: DEFAULT,
  };
  if (o.model.selection === "unsupported" || o.model.policy === "pinned") return [first];
  const names = o.model.policy === "list" ? o.model.allowed : o.model.aliases;
  return [first, ...names.map((m) => ({ label: m, value: m }))];
}
export const effortItems = (o: ClientOptions) => [
  { label: "Client default", value: DEFAULT },
  ...o.efforts.map((e) => ({ label: e, value: e })),
];
export function modelNote(o: ClientOptions): string {
  if (o.model.selection === "unsupported") return `${o.title} takes no model from here.`;
  if (o.model.policy === "pinned")
    return `The configuration pins ${o.model.default}. List others under agents.clients.${o.client}.models to choose.`;
  return "Whether your account may use a model is known only when it runs.";
}

/** What the engine is asked for: only what was really chosen. */
export function profileParams(c: Choice): Record<string, string | number> {
  return {
    ...(c.model !== DEFAULT ? { model: c.model } : {}),
    ...(c.effort !== DEFAULT ? { effort: c.effort } : {}),
    ...(c.maxOutputTokens > 0 ? { maxOutputTokens: c.maxOutputTokens } : {}),
  };
}

export function estimateWords(e: Estimate | null): { context: string; total: string } {
  const range = (a: number, b: number) => `${compactTokens(a)}–${compactTokens(b)} tokens`;
  return {
    context: e?.initialContext
      ? `~${range(e.initialContext.low, e.initialContext.high)} (${e.initialContext.method}, from the text)`
      : "Not available: the specification was not read",
    total: e?.expectedTotal
      ? `${range(e.expectedTotal.p50, e.expectedTotal.p90)}, half to nine in ten of ${e.expectedTotal.sampleCount} comparable launches${e.expectedTotal.lowerBounds ? ` (${e.expectedTotal.lowerBounds} cut short, which does not change it)` : ""}`
      : `Not available: ${e?.unavailable ?? "nothing to compare with"}`,
  };
}

export function usageWords(u: Observed | null | undefined): string {
  if (!u || u.completeness === "unavailable") return "Not reported by the client";
  const parts = [
    u.input !== undefined && `${compactTokens(u.input)} input`,
    u.output !== undefined && `${compactTokens(u.output)} output`,
    u.reasoning !== undefined && `${compactTokens(u.reasoning)} of it reasoning`,
    u.cacheRead !== undefined && `${compactTokens(u.cacheRead)} read from cache`,
    u.cacheWrite !== undefined && `${compactTokens(u.cacheWrite)} written to cache`,
  ].filter(Boolean);
  return `${u.completeness === "lower-bound" ? "At least " : ""}${parts.join(" · ")}`;
}
