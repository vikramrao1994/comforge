/** The word table of the task classifier is made from its example requests (issue #241, R1). */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { LEARNED_FROM, WEIGHTS } from "../../packages/cli/src/intentWeights.ts";

const sets = path.join(import.meta.dir, "../../benchmarks/agent-integration");

describe("the word table", () => {
  test("is the one its example requests make: bun tooling/intent/train.ts", () => {
    const from = createHash("sha256");
    const dir = path.join(sets, "dev");
    for (const f of readdirSync(dir).sort()) from.update(readFileSync(path.join(dir, f)));
    expect(from.digest("hex")).toBe(LEARNED_FROM);
    expect(WEIGHTS.length).toBeLessThan(400_000);
  });

  test("four everyday requests of the evaluation are also among its examples, and are named there", () => {
    const text = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
    const items = (f: string) => (JSON.parse(readFileSync(path.join(sets, f), "utf8")) as { items: { task: string }[] }).items;
    const learned = new Set(readdirSync(path.join(sets, "dev")).flatMap((f) => items(`dev/${f}`).map((i) => text(i.task))));
    const shared = items("holdout-v4.json").filter((i) => learned.has(text(i.task)));
    const { sealing } = JSON.parse(readFileSync(path.join(sets, "holdout-v4.json"), "utf8")) as {
      sealing: { alsoAmongTheExamples: string[] };
    };
    expect(shared.map((i) => i.task).sort()).toEqual([...sealing.alsoAmongTheExamples].sort());
  });
});
