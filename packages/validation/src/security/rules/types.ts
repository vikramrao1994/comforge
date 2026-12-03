import type { Confidence } from "../contracts.ts";

/** What a rule reports before the engine assigns identity, status, severity and blocking. */
export interface RawFinding {
  readonly code: string;
  readonly path: string;
  readonly line?: number;
  /** Identity-bearing subject (redacted before it reaches here). */
  readonly subject?: string;
  readonly message: string;
  readonly confidence: Confidence;
  readonly evidence?: { readonly before?: string; readonly after?: string };
  /** Overrides the rule's remediation for this code. */
  readonly remediation?: string;
}

/** A supported-format file that could not be parsed: never silently treated as clean. */
export class Unparseable extends Error {}

export interface RuleEnv {
  readonly trustedEndpoints: readonly string[];
}

/**
 * A rule type. `inspect` reports what holds in one state (compared before/after by identity);
 * `compare` reports what a transition did (always new). Both may throw `Unparseable`.
 */
export interface RuleType<R> {
  inspect?(path: string, text: string, rule: R, env: RuleEnv): RawFinding[];
  compare?(
    path: string,
    before: string | undefined,
    after: string | undefined,
    rule: R,
    env: RuleEnv,
  ): RawFinding[];
}

export function parseJsonObject(text: string, what: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Unparseable(
      `${what} is not valid JSON (${error instanceof Error ? error.message : String(error)}); comments and trailing commas are not supported`,
    );
  }
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Unparseable(`${what} is not a JSON object`);
  return value as Record<string, unknown>;
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

export const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Items of `after` not in `before`, and of `before` not in `after` (by value). */
export function listDelta(
  before: readonly string[],
  after: readonly string[],
): { added: string[]; removed: string[] } {
  const b = new Set(before);
  const a = new Set(after);
  return {
    added: [...a].filter((x) => !b.has(x)).sort(),
    removed: [...b].filter((x) => !a.has(x)).sort(),
  };
}

/** 1-based line of the first occurrence of `needle` in `text`, if any. */
export function lineOf(text: string | undefined, needle: string): number | undefined {
  if (!text || !needle) return undefined;
  const at = text.indexOf(needle);
  if (at === -1) return undefined;
  return text.slice(0, at).split("\n").length;
}
