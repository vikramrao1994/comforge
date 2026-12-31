/** The word table of the task classifier (issue #241, R1): made from its sources, small, and sure or silent. */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { classifyIntent, intentClasses } from "../src/intent.ts";
import { LEARNED_FROM, WEIGHTS } from "../src/intentWeights.ts";
import { packWeights, readTable, WORD_CLASSES, ZERO } from "../src/intentWords.ts";

const sets = path.join(import.meta.dir, "../../../benchmarks/agent-integration");

describe("the table", () => {
  test("is the one its example requests make: bun tooling/intent/train.ts", () => {
    const from = createHash("sha256");
    const dir = path.join(sets, "dev");
    for (const f of readdirSync(dir).sort()) from.update(readFileSync(path.join(dir, f)));
    expect(from.digest("hex")).toBe(LEARNED_FROM);
    expect(WEIGHTS.length).toBeLessThan(400_000);
  });

  test("a line holds every step there and back", () => {
    const steps = [-ZERO, -1, 0, 1, ZERO, 7, -9, 3, 0];
    const t = readTable(`\n${packWeights(steps)}two words\n`, [], 1);
    expect(t.weights.get("two words")).toEqual(steps);
    expect(steps.length).toBe(WORD_CLASSES.length);
  });

  test("four everyday requests of the evaluation are also among its examples, and are named there", () => {
    const text = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
    const items = (f: string) =>
      (JSON.parse(readFileSync(path.join(sets, f), "utf8")) as { items: { task: string }[] }).items;
    const learned = new Set(
      readdirSync(path.join(sets, "dev")).flatMap((f) =>
        items(`dev/${f}`).map((i) => text(i.task)),
      ),
    );
    const shared = items("holdout-v4.json").filter((i) => learned.has(text(i.task)));
    const { sealing } = JSON.parse(readFileSync(path.join(sets, "holdout-v4.json"), "utf8")) as {
      sealing: { alsoAmongTheExamples: string[] };
    };
    expect(shared.map((i) => i.task).sort()).toEqual([...sealing.alsoAmongTheExamples].sort());
  });
});

describe("the answer", () => {
  test("is no class for what is not about the repository, and never a guess for noise", () => {
    for (const task of [
      "",
      "???",
      "asdf qwer",
      "what is the capital of peru",
      "translate this to german",
    ])
      expect(classifyIntent(task).recommendation, task).toBeNull();
  });

  test("names the words that spoke for it, and the repository's own cue goes first", () => {
    const task = "who signed off on dropping the old importer";
    expect(classifyIntent(task).matched.length).toBeGreaterThan(0);
    const own = intentClasses({ review: { cues: ["signed off"] } });
    expect(classifyIntent(task, own).class).toBe("review");
  });
});
