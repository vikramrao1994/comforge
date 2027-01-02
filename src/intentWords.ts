/**
 * How likely each kind of task is, by the words of the request: a table of weights for words, neighbouring
 * words and the phrase rules of `intent.ts`, added up. Arithmetic over a fixed table: the same words give the
 * same answer on every computer, nothing is asked of a model or a network, and nothing is learned here.
 *
 * The table (`intentWeights.ts`) is generated from labelled example requests by `tooling/intent/train.ts`.
 * Fixed phrases alone placed 58 % of unseen requests; most people say it another way.
 */
import { BIAS, SCALE, WEIGHTS } from "./intentWeights.ts";

export const WORD_CLASSES = [
  "history",
  "handover",
  "review",
  "navigation",
  "implementation",
  "delivery",
  "onboarding",
  "assurance",
  "none",
] as const;
export type WordClass = (typeof WORD_CLASSES)[number];

/** Polite and connecting words that say nothing about the kind of task. */
const EMPTY = new Set([
  "please",
  "pls",
  "hey",
  "hi",
  "ok",
  "okay",
  "so",
  "now",
  "just",
  "thanks",
  "btw",
]);

const stem = (w: string) =>
  w.length > 4
    ? w
        .replace(/ies$/, "y")
        .replace(/(?:ing|ed|es|s|ly|er)$/, "")
        .replace(/(.)\1$/, "$1")
        .replace(/e$/, "")
    : w;

/** `rules`: how many cues and patterns of each class matched, from `intent.ts`. */
export function wordFeatures(
  task: string,
  rules: Readonly<Record<string, number>>,
): readonly string[] {
  const words = task
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "")
    // A ticket, a number of an issue and any other number: which one it is says nothing.
    .replace(/\b[a-z][a-z0-9]*-\d+\b/g, " tkt ")
    .replace(/#\d+/g, " num ")
    .replace(/\d+/g, " n ")
    .replace(/[^\p{L}?]+/gu, " ")
    .replace(/\?/g, " ? ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(stem)
    .filter((w) => !EMPTY.has(w));
  const out = new Set<string>();
  words.forEach((w, i) => {
    out.add(w);
    // The beginning alone too: it joins forms that the endings above do not.
    if (w.length > 5) out.add(`${w.slice(0, 5)}~`);
    if (i + 1 < words.length) out.add(`${w} ${words[i + 1]}`);
  });
  out.add(`^${words[0] ?? ""}`);
  out.add(`^${words[0] ?? ""} ${words[1] ?? ""}`);
  out.add(`${words.at(-1) ?? ""}$`);
  out.add(words.length < 5 ? "#short" : words.length > 18 ? "#long" : "#mid");
  for (const [id, n] of Object.entries(rules)) {
    if (n > 0) out.add(`#${id}`);
    if (n > 1) out.add(`#${id}2`);
  }
  return [...out];
}

// --- the table, packed ----------------------------------------------------------------------------

/** One character for each of 87 steps, the middle one zero. None needs an escape in a template string, and none makes
 * a line read like an address. */
const STEPS =
  "!#%&()*+,-/0123456789:;<=>?ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_abcdefghijklmnopqrstuvwxyz{|}~";
export const ZERO = (STEPS.length - 1) / 2;
export const packWeights = (steps: readonly number[]): string =>
  steps.map((s) => STEPS[Math.max(-ZERO, Math.min(ZERO, s)) + ZERO]).join("");

export interface Table {
  readonly weights: ReadonlyMap<string, readonly number[]>;
  readonly bias: readonly number[];
  readonly scale: number;
}
/** A line is a feature's weights, one character for each class, and the feature itself. */
export function readTable(packed: string, bias: readonly number[], scale: number): Table {
  const value = new Map([...STEPS].map((c, i) => [c, i - ZERO]));
  const weights = new Map<string, readonly number[]>();
  const width = WORD_CLASSES.length;
  for (const line of packed.split("\n"))
    if (line.length > width)
      weights.set(
        line.slice(width),
        [...line.slice(0, width)].map((c) => value.get(c) ?? 0),
      );
  return { weights, bias, scale };
}
let shipped: Table | undefined;

export interface Ranked {
  id: WordClass;
  /** Its share of the whole, 0 to 1: a margin to compare, not a probability to rely on. */
  share: number;
}
/** Every class, the likeliest first, and the words that spoke most for it. */
export function rankByWords(
  task: string,
  rules: Readonly<Record<string, number>>,
  table?: Table,
): { ranked: Ranked[]; words: string[] } {
  shipped ??= readTable(WEIGHTS, BIAS, SCALE);
  const { weights, bias, scale } = table ?? shipped;
  const known = wordFeatures(task, rules).flatMap((f) => {
    const w = weights.get(f);
    return w ? [{ f, w }] : [];
  });
  const share = scale / Math.sqrt(known.length || 1);
  const scores = WORD_CLASSES.map((_, k) =>
    known.reduce((sum, { w }) => sum + (w[k] as number) * share, bias[k] as number),
  );
  const top = Math.max(...scores);
  const raised = scores.map((s) => Math.exp(s - top));
  const total = raised.reduce((a, b) => a + b, 0);
  const ranked = WORD_CLASSES.map((id, k) => ({ id, share: (raised[k] as number) / total })).sort(
    (a, b) => b.share - a.share || a.id.localeCompare(b.id),
  );
  const best = WORD_CLASSES.indexOf((ranked[0] as Ranked).id);
  const words = known
    .filter(({ f, w }) => !f.startsWith("#") && (w[best] as number) > 0)
    .sort((a, b) => (b.w[best] as number) - (a.w[best] as number))
    .slice(0, 4)
    .map(({ f }) => f.replace(/^\^|\$$/g, "").trim());
  return { ranked, words: [...new Set(words)] };
}
