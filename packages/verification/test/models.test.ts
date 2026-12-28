/**
 * The real engine, when one is named by COMFORGE_VERIFICATION_TEST_ENGINE (engine/README.md builds
 * it). Without it these tests are skipped and say so: nothing else in the repository needs the engine.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  type Bounds,
  createEngine,
  type ModelId,
  QUESTIONS,
  type VerificationReport,
} from "../src/index.ts";
import { BOUNDS, digest, graph, input, limits, settingsFor } from "./fixtures.ts";

const file = process.env.COMFORGE_VERIFICATION_TEST_ENGINE;
const engine = file
  ? createEngine({ settingsFile: settingsFor(file, digest(readFileSync(file))), checkout: null })
  : null;
const ask = (
  model: ModelId,
  bounds: Bounds = BOUNDS,
  weaken = 0,
  l = {},
): Promise<VerificationReport> =>
  (engine as NonNullable<typeof engine>).verify(input(model, { bounds, weaken }), limits(l));
const steps = (r: VerificationReport) => r.witness.slice(1).map((s) => s.action);

describe.skipIf(!engine)("policy-relaxation/v1", () => {
  test("holds in every state, and the states are as many as counted before", async () => {
    const r = await ask("policy-relaxation/v1");
    expect(r).toMatchObject({ outcome: "proved", complete: true, states: 66_048, weakened: null });
    expect(r.relevant).toBeGreaterThan(1000);
  });

  test("each guard is needed: without it there is a way through, and it ends in an accepted change", async () => {
    const seen: string[] = [];
    for (let i = 1; i <= 9; i++) {
      const r = await ask("policy-relaxation/v1", BOUNDS, i);
      expect([r.weakened, r.outcome]).toEqual([r.weakened, "counterexample"]);
      expect(r.witness.at(-1)?.state).toMatchObject({ verdict: "Accepted" });
      seen.push(r.weakened as string);
    }
    expect(seen).toEqual([
      "candidate",
      "repository",
      "base",
      "expiry",
      "revocation",
      "authority",
      "unknown-class",
      "mixed-class",
      "other-findings",
    ]);
  });

  test("a stale approval: authorized, then another candidate that drops required coverage", async () => {
    const r = await ask("policy-relaxation/v1", BOUNDS, 1);
    expect(steps(r).slice(-3)).toEqual([
      expect.stringContaining("drops coverage"),
      "give a reason",
      "evaluate",
    ]);
  });
});

describe.skipIf(!engine)("dispatcher-lifecycle/v1", () => {
  test("holds within both bounds that the scope asks for", async () => {
    const lifecycle = QUESTIONS.dispatcher.filter((q) => q.model === "dispatcher-lifecycle/v1");
    const reports = await Promise.all(lifecycle.map((q) => ask(q.model, q.bounds)));
    expect(reports.map((r) => [r.outcome, r.complete, r.states])).toEqual([
      ["proved", true, 16_890],
      ["proved", true, 202_704],
    ]);
  });

  test("each guard is needed, and its loss breaks the property it is for", async () => {
    const two = { ...BOUNDS, jobs: 2, attempts: 1, concurrent: 1 };
    const found: Record<string, string | null> = {};
    for (let i = 1; i <= 8; i++) {
      const r = await ask("dispatcher-lifecycle/v1", i === 8 ? two : BOUNDS, i);
      expect(r.outcome).toBe("counterexample");
      found[r.weakened as string] = (r.property as string).replace(/^.*custom:/, "");
    }
    expect(found).toEqual({
      "claim-ready-only": "two-agents",
      fencing: "write-without-lease",
      "launch-grant": "launch-without-grant",
      "completion-evidence": "completed-without-evidence",
      "delivery-resolved": "sent-while-unresolved",
      "retry-held-only": "two-agents",
      "recover-agent-ended": "two-agents",
      concurrency: "too-many-at-once",
    });
  });

  test("a limit is never a proof, not even one state short of it", async () => {
    const at = (maxStates: number) => ask("dispatcher-lifecycle/v1", BOUNDS, 0, { maxStates });
    expect(await at(1)).toMatchObject({
      outcome: "inconclusive",
      reason: "state-limit",
      complete: false,
    });
    expect(await at(16_889)).toMatchObject({
      outcome: "inconclusive",
      reason: "state-limit",
      complete: false,
    });
    expect(await at(16_890)).toMatchObject({ outcome: "proved", complete: true });
  });
});

/** The two gaps that the models found, now closed; conformance.test.ts asks the real dispatcher. */
describe.skipIf(!engine)("what the dispatcher lacked", () => {
  test("an agent that is not recorded before it runs gets another one beside it", async () => {
    const r = await ask("dispatcher-launch/v1", BOUNDS, 1);
    expect(r).toMatchObject({
      outcome: "counterexample",
      weakened: "record-before-release",
      property: expect.stringContaining("two-agents"),
    });
    expect(steps(r).filter((s) => s.includes("the agent runs"))).toHaveLength(2);
    const late = await ask("dispatcher-launch/v1", BOUNDS, 2);
    expect(late).toMatchObject({
      outcome: "counterexample",
      weakened: "release-under-lease",
      property: expect.stringContaining("started-too-late"),
    });
    expect(await ask("dispatcher-launch/v1")).toMatchObject({
      outcome: "proved",
      states: 66_262,
      weakened: null,
    });
  });

  test("without comparing with the checkout, a job is completed over work that was not delivered", async () => {
    const r = await ask("dispatcher-completion/v1", BOUNDS, 1);
    expect(r).toMatchObject({
      outcome: "counterexample",
      weakened: "compare-heads",
      property: expect.stringContaining("completed-over-other-work"),
    });
    expect((r.witness.at(-1)?.state as { a: object }).a).toMatchObject({
      phase: "Completed",
      attempts: 2,
      checked: 1,
      remote: 1,
    });
    expect(await ask("dispatcher-completion/v1")).toMatchObject({
      outcome: "proved",
      weakened: null,
    });
  });
});

describe.skipIf(!engine)("graph-policy/v1", () => {
  const judge = (over = {}) =>
    (engine as NonNullable<typeof engine>).verify(
      input("graph-policy/v1", { graph: graph(over) }),
      limits(),
    );

  test("an edge without an end is an error, and a graph with nothing to judge proves nothing", async () => {
    expect((await judge({ edges: [0, 7, 0, 0] })).outcome).toBe("error");
    expect(await judge({ edges: [] })).toMatchObject({
      outcome: "inconclusive",
      reason: "empty-subject",
    });
    expect((await judge({ domain_rule: false, cycle_rule: false })).outcome).toBe("inconclusive");
  });

  test("the design cases: safe, forbidden, a missing analyzer", async () => {
    expect(await judge()).toMatchObject({ outcome: "proved", complete: true });
    expect(await judge({ edges: [0, 1, 0, 0] })).toMatchObject({
      outcome: "counterexample",
      imports: [{ from: "src/a/x.ts", to: "src/b/y.ts", fromDomain: "a", toDomain: "b" }],
    });
    expect(await judge({ required: ["typescript", "go"] })).toMatchObject({
      outcome: "inconclusive",
      reason: "incomplete-facts",
      complete: false,
      gaps: ["analyzer go is required and not configured"],
    });
  });

  test("a domain is a folder, not a prefix of a name, and the innermost one counts", async () => {
    const domains = [
      { id: "a", root: "src/a", may_import: [] },
      { id: "in", root: "src/a/in", may_import: [] },
    ];
    const files = ["src/a/x.ts", "src/ab/y.ts", "src/a/in/z.ts"];
    const r = await judge({ domains, files, edges: [0, 1, 0, 0, 0, 2, 0, 0] });
    expect(r.imports.map((i) => i.to)).toEqual(["src/a/in/z.ts"]);
  });

  test("a circle of 20,000 files does not exhaust a stack, and its way round is whole", async () => {
    const n = 20_000;
    const r = await judge({
      files: Array.from({ length: n }, (_, i) => `src/a/${i}.ts`),
      edges: Array.from({ length: n }, (_, i) => [i, (i + 1) % n, 0, 0]).flat(),
    });
    expect([r.circles.length, r.circles[0]?.files.length, r.circles[0]?.path.length]).toEqual([
      1,
      n,
      n + 1,
    ]);
  });

  test("the same question has the same answer, byte for byte", async () => {
    const all = await Promise.all([1, 2, 3].map(() => ask("dispatcher-completion/v1", BOUNDS, 1)));
    expect(new Set(all.map((r) => JSON.stringify(r))).size).toBe(1);
  });
});

test.skipIf(!!engine)(
  "SKIPPED: the engine's own tests; set COMFORGE_VERIFICATION_TEST_ENGINE to run them",
  () => {},
);
