/**
 * Cost: none — in process; no model, no network
 *
 *   bun benchmarks/agent-integration/routing.ts --set FILE [--root DIR] [--out FILE]
 *
 * The task classifier of a source tree on one labelled set, scored strictly: one class or none has to be
 * the label. "mixed" is not right, and no class is right only where the label is `none`. The rules were
 * fixed before the sealed set was opened (issue #241, R1).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const arg = (n: string) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const file = arg("--set");
if (!file) throw new Error("--set FILE is required");
const root = path.resolve(arg("--root") ?? path.join(import.meta.dir, "../.."));
const src = path.join(root, "packages/cli/src");
const { classifyIntent } = await import(path.join(src, "intent.ts"));
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");

interface Item {
  id: string;
  task: string;
  label: string;
  accept?: string[];
}
const text = readFileSync(file, "utf8");
const { items } = JSON.parse(text) as { items: Item[] };
const rows = items.map((i) => {
  const r = classifyIntent(i.task);
  const got: string = r.class ?? "none";
  return { id: i.id, label: i.label, got, right: got === i.label || !!i.accept?.includes(got) };
});
const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
const share = (n: number, of: number) => (of ? Math.round((1000 * n) / of) / 1000 : null);
const labels = [...new Set(items.map((i) => i.label))].sort();
const right = count((r) => r.right);
const wrong = count((r) => !r.right && r.got !== "none");
const result = {
  schema: "comforge-routing-result/v1",
  set: { file: path.basename(file), sha256: createHash("sha256").update(text).digest("hex") },
  classifier: Object.fromEntries(
    ["intent.ts", "intentWords.ts", "intentWeights.ts"]
      .filter((f) => existsSync(path.join(src, f)))
      .map((f) => [f, sha(path.join(src, f))]),
  ),
  script: sha(import.meta.path),
  tasks: rows.length,
  right,
  rightShare: share(right, rows.length),
  wrongClass: wrong,
  wrongShare: share(wrong, rows.length),
  /** A task that has a class, and was given none: the agent goes on with its own tools. */
  notSure: count((r) => !r.right && r.got === "none"),
  /** Of the tasks that have a class: how many were given one at all. */
  coverage: share(
    count((r) => r.label !== "none" && r.got !== "none"),
    count((r) => r.label !== "none"),
  ),
  noneKept: `${count((r) => r.label === "none" && r.got === "none")} of ${count((r) => r.label === "none")}`,
  perClass: Object.fromEntries(
    labels.map((l) => {
      const of = count((r) => r.label === l);
      const given = count((r) => r.got === l);
      const hit = count((r) => r.label === l && r.got === l);
      return [l, { of, right: hit, recall: share(hit, of), precision: share(hit, given) }];
    }),
  ),
  errors: rows.filter((r) => !r.right).map(({ id, label, got }) => ({ id, label, got })),
};
const out = arg("--out");
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
const { errors, perClass, ...short } = result;
console.log(JSON.stringify(short, null, 1));
for (const [l, c] of Object.entries(perClass))
  console.log(`${l.padEnd(15)} recall ${c.recall}  precision ${c.precision}`);
console.log(`errors: ${errors.length}`);
