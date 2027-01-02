/** The word table of the task classifier (issue #241, R1): sure or silent. */
import { describe, expect, test } from "bun:test";
import { classifyIntent, intentClasses } from "../src/intent.ts";
import { packWeights, readTable, WORD_CLASSES, ZERO } from "../src/intentWords.ts";

describe("the table", () => {
  test("a line holds every step there and back", () => {
    const steps = [-ZERO, -1, 0, 1, ZERO, 7, -9, 3, 0];
    const t = readTable(`\n${packWeights(steps)}two words\n`, [], 1);
    expect(t.weights.get("two words")).toEqual(steps);
    expect(steps.length).toBe(WORD_CLASSES.length);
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

  test("a bare setup request is one, and a near miss without a phrase stays unanswered", () => {
    for (const task of ["set up comforge", "Set up Comforge", "please set up comforge"])
      expect(classifyIntent(task).class, task).toBe("onboarding");
    expect(classifyIntent("set up docker").class).toBeNull();
  });

  test("names the words that spoke for it, and the repository's own cue goes first", () => {
    const task = "who signed off on dropping the old importer";
    expect(classifyIntent(task).matched.length).toBeGreaterThan(0);
    const own = intentClasses({ review: { cues: ["signed off"] } });
    expect(classifyIntent(task, own).class).toBe("review");
  });
});
