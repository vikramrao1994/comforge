/**
 * Cost: none — a minute of arithmetic; no model, no network
 *
 *   bun tooling/intent/train.ts            # writes packages/cli/src/intentWeights.ts
 *   bun tooling/intent/train.ts --check    # what it says on an author it did not learn from
 *
 * Makes the weight table of the task classifier (`packages/cli/src/intentWords.ts`) from the labelled example
 * requests in benchmarks/agent-integration/dev/: multinomial logistic regression, with fixed order, steps
 * and rounding, so the same files give the same table. Sealed evaluation sets are never read here.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ruleHits } from "../../packages/cli/src/intent.ts";
import {
  packWeights,
  rankByWords,
  readTable,
  type Table,
  WORD_CLASSES,
  wordFeatures,
  ZERO,
} from "../../packages/cli/src/intentWords.ts";

const root = path.join(import.meta.dir, "../..");
const dir = path.join(root, "benchmarks/agent-integration/dev");
const target = path.join(root, "packages/cli/src/intentWeights.ts");
interface Item {
  task: string;
  label: (typeof WORD_CLASSES)[number];
}
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .sort();
const sets = files.map(
  (f) => (JSON.parse(readFileSync(path.join(dir, f), "utf8")) as { items: Item[] }).items,
);

const EPOCHS = 30;
/** A feature seen once is a coincidence, and would make the table six times as long. */
const SEEN = 2;
const cache = new Map<string, readonly string[]>();
const featuresOf = (task: string) => {
  const known = cache.get(task);
  if (known) return known;
  const made = wordFeatures(task, ruleHits(task));
  cache.set(task, made);
  return made;
};

function train(items: readonly Item[]): { packed: string; bias: number[]; scale: number } {
  const seen = new Map<string, number>();
  const all = items.map((i) => featuresOf(i.task));
  for (const x of all) for (const f of x) seen.set(f, (seen.get(f) ?? 0) + 1);
  const id = new Map<string, number>();
  for (const f of [...seen.keys()].sort()) if ((seen.get(f) as number) >= SEEN) id.set(f, id.size);
  const K = WORD_CLASSES.length;
  const D = id.size;
  const W = new Float64Array(K * D);
  const sum = new Float64Array(K * D);
  const G = new Float64Array(K * D).fill(1e-8);
  const B = new Float64Array(K);
  const rows = all.map((x) => x.flatMap((f) => id.get(f) ?? []));
  const labels = items.map((i) => WORD_CLASSES.indexOf(i.label));
  // A fixed sequence of numbers: the order of the examples is part of the result.
  let state = 1;
  const random = () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
  const order = items.map((_, i) => i);
  let averaged = 0;
  for (let e = 0; e < EPOCHS; e++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j] as number, order[i] as number];
    }
    for (const i of order) {
      const x = rows[i] as number[];
      const share = 1 / Math.sqrt(x.length || 1);
      const s = Array.from(B);
      for (const f of x)
        for (let k = 0; k < K; k++) s[k] = (s[k] as number) + (W[k * D + f] as number) * share;
      const top = Math.max(...s);
      const p = s.map((v) => Math.exp(v - top));
      const total = p.reduce((a, b) => a + b, 0);
      for (let k = 0; k < K; k++) {
        const g = (p[k] as number) / total - (k === labels[i] ? 1 : 0);
        B[k] = (B[k] as number) - 0.02 * g;
        for (const f of x) {
          const q = k * D + f;
          const step = g * share + 1e-4 * (W[q] as number);
          G[q] = (G[q] as number) + step * step;
          W[q] = (W[q] as number) - (0.5 * step) / Math.sqrt(G[q] as number);
        }
      }
    }
    // The mean of the later rounds: one unusual example moves it less than the last round.
    if (e >= EPOCHS / 2) {
      averaged++;
      for (let q = 0; q < sum.length; q++) sum[q] = (sum[q] as number) + (W[q] as number);
    }
  }
  const mean = sum.map((v) => v / averaged);
  // The few largest are cut off, so that the others keep their differences.
  const sizes = Array.from(mean, Math.abs).sort((a, b) => a - b);
  const scale = Number(((sizes[Math.floor(sizes.length * 0.999)] as number) / ZERO).toFixed(5));
  const lines = [...id].flatMap(([f, i]) => {
    const steps = WORD_CLASSES.map((_, k) => Math.round((mean[k * D + i] as number) / scale));
    return steps.some((s) => s !== 0) ? [`${packWeights(steps)}${f}`] : [];
  });
  return {
    packed: lines.join("\n"),
    bias: Array.from(B, (b) => Number(b.toFixed(3))),
    scale,
  };
}

if (process.argv.includes("--check")) {
  const margins = [0, 0.1, 0.15, 0.2, 0.25];
  const right = margins.map(() => 0);
  const wrong = margins.map(() => 0);
  let n = 0;
  sets.forEach((set, out) => {
    const t = train(sets.filter((_, i) => i !== out).flat());
    const table: Table = readTable(t.packed, t.bias, t.scale);
    for (const { task, label } of set) {
      const [a, b] = rankByWords(task, ruleHits(task), table).ranked;
      n++;
      margins.forEach((m, i) => {
        const got = a && b && a.share - b.share >= m ? a.id : "none";
        if (got === label) right[i] = (right[i] as number) + 1;
        else if (got !== "none") wrong[i] = (wrong[i] as number) + 1;
      });
    }
  });
  const pct = (v: number | undefined) => `${((100 * (v ?? 0)) / n).toFixed(1)} %`;
  console.log(`${n} requests, each by an author the table did not learn from`);
  margins.forEach((m, i) => {
    console.log(`margin ${m}: right ${pct(right[i])}, wrong class ${pct(wrong[i])}`);
  });
} else {
  const { packed, bias, scale } = train(sets.flat());
  const from = createHash("sha256");
  for (const f of files) from.update(readFileSync(path.join(dir, f)));
  writeFileSync(
    target,
    `/**
 * Generated by \`bun tooling/intent/train.ts\` from ${sets.flat().length} labelled example requests; never edited by hand.
 * One line for each word or pair of words: a weight for each class, packed (\`intentWords.ts\` reads it), then the words.
 */
export const LEARNED_FROM = "${from.digest("hex")}";
export const SCALE = ${scale};
export const BIAS: readonly number[] = [
  ${bias.join(", ")},
];
/** Typed as text: otherwise the type declaration repeats all of it. */
export const WEIGHTS: string = \`
${packed}
\`;
`,
  );
  console.log(`${packed.split("\n").length} lines, ${Math.round(packed.length / 1024)} KB`);
}
