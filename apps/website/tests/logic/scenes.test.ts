/**
 * The homepage's scenes (issue #227, R3): every one resolved from the recorded transcripts, and none
 * that says more than its record. The builder is tested by giving it scenes that lie.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CAPABILITIES, CONTEXT } from "../../app/utils/homepage";
import { lineOf, OUTCOMES } from "../../app/utils/sceneLine";
import { PROPS, VERBS } from "../../app/utils/verbs";
import { buildScenarios } from "../../lib/scenarios";
import {
  buildScenes,
  CAPABILITY_SCENES,
  HERO_SCENES,
  ORIGINS,
  type SceneDef,
  UNKNOWN_SCENE,
} from "../../lib/scenes";

const ROOT = path.resolve(__dirname, "../../../..");
const scenarios = buildScenarios((rel) => readFileSync(path.join(ROOT, rel), "utf8"));
const hero = buildScenes(HERO_SCENES, scenarios);
const blocks = buildScenes(CAPABILITY_SCENES, scenarios);
const of = (id: string) => HERO_SCENES.find((s) => s.id === id) as SceneDef;
const refused = (d: SceneDef) => () => buildScenes([d], scenarios);

describe("the scenes and their records", () => {
  it("tells one piece of work in six steps, with a stop and a way back before the pull request", () => {
    expect(hero.map((s) => s.stage)).toEqual([
      "Plan",
      "Build",
      "Blocked",
      "Revise",
      "Verify",
      "Deliver",
    ]);
    expect(blocks.map((s) => s.id)).toEqual(CAPABILITIES.map((c) => c.id));
  });
  it("carries the recorded line, the exit code and the transcript of every step that was recorded", () => {
    for (const s of [...hero, ...blocks].filter((x) => x.origin !== "schematic")) {
      expect(s.evidence?.source, s.id).toMatch(/^\/docs\/demos\//);
      expect(s.evidence?.line.length, s.id).toBeGreaterThan(3);
      expect(typeof s.evidence?.exit, s.id).toBe("number");
    }
    const stop = hero.find((s) => s.id === "stop");
    expect([stop?.evidence?.exit, stop?.evidence?.line]).toEqual([
      1,
      expect.stringContaining("is not PASS"),
    ]);
    expect(blocks.find((s) => s.id === "recovery")?.evidence).toMatchObject({
      exit: 4,
      line: "delivery: incomplete",
    });
  });
  it("builds from the same digest that was planned", () => {
    // Quoted from the record, not the raw line of data: and a quote that is not in it is refused.
    expect(hero.find((s) => s.id === "build")?.evidence?.line).toMatch(
      /^the digest that was published: [0-9a-f]{12}…$/,
    );
    expect(refused({ ...of("build"), quote: { pattern: "nope(.)", as: "$1" } })).toThrow(
      /quote that is not in its record/,
    );
  });
  it("says which runs the six steps are of, and which were commands and which calls over MCP", () => {
    expect(hero.map((s) => [s.id, s.origin, s.evidence?.run])).toEqual([
      ["plan", "recorded-sdk", "connected-agents"],
      ["build", "recorded-cli", "connected-agents"],
      ["stop", "recorded-cli", "security-blocked-regression"],
      ["return", "recorded-cli", "security-blocked-regression"],
      ["verify", "recorded-cli", "first-workflow"],
      ["deliver", "recorded-cli", "first-workflow"],
    ]);
  });
  it("one schematic, labelled, with no runner and no outcome", () => {
    const drawn = blocks.filter((s) => s.origin === "schematic");
    expect(drawn.map((s) => [s.id, s.outcome, s.evidence])).toEqual([
      ["intelligence", "planned", null],
    ]);
    expect(ORIGINS.schematic).toMatch(/not a run/);
  });
});

describe("a scene that says more than its record is not built", () => {
  const at = (scenario: string, id: string) => ({ scenario, id });
  const plain = { who: "Repository checks", kind: "checks" as const };
  const cases: [string, SceneDef, RegExp][] = [
    [
      "a stop whose command succeeded",
      { ...of("stop"), step: at("blocked", "pass") },
      /does not call a refusal/,
    ],
    [
      "a lost answer called a stop",
      {
        ...of("stop"),
        step: at("recovery", "drop"),
        also: [],
        from: plain,
        boundary: { label: "Policy" },
      },
      /does not call a refusal/,
    ],
    [
      "something passed on by a command that failed",
      { ...of("deliver"), step: at("recovery", "drop") },
      /failed or said nothing/,
    ],
    [
      "a tick for a step that printed no pass",
      { ...of("verify"), step: at("delivery", "start") },
      /does not call a pass/,
    ],
    ["a stop with no boundary", { ...of("stop"), boundary: undefined }, /no boundary/],
    ["a tick without a result", { ...of("deliver"), verb: "result" }, /tick without a result/],
    [
      "an unknown outcome of a step that ended well",
      { ...of("deliver"), outcome: "unknown", verb: "hold" },
      /does not leave open/,
    ],
    [
      "a number that no step printed",
      { ...of("deliver"), object: { label: "Pull request #999", icon: "x" } },
      /number 999 is not/,
    ],
    [
      "a command called a run over MCP",
      { ...of("deliver"), origin: "recorded-sdk" },
      /its step was a command/,
    ],
    [
      "a call over MCP called a command",
      { ...of("plan"), origin: "recorded-cli" },
      /its step was a call over MCP/,
    ],
    [
      "a product's name on a test client",
      { ...of("plan"), from: { who: "ChatGPT", kind: "agent", runner: "planner" } },
      /"ChatGPT" is not a name/,
    ],
    [
      "a runner the record does not name",
      { ...of("build"), to: { who: "Agent B", kind: "agent", runner: "agent-b" } },
      /"agent-b" is not the step's/,
    ],
    [
      "a return with no failed step before it",
      { ...of("return"), also: undefined },
      /no failed step/,
    ],
    [
      "a step of another run",
      { ...of("return"), also: ["refused"] },
      /not earlier in the same run/,
    ],
    [
      "a later step of the same run",
      { ...of("return"), also: ["check", "pass"] },
      /not earlier in the same run/,
    ],
    [
      "a step that is not in the scenarios",
      { ...of("plan"), step: at("handoff", "nope") },
      /not in the scenarios/,
    ],
    [
      "a documented step",
      { ...of("stop"), step: at("follow-up", "failing"), also: [], from: plain },
      /documented, not recorded/,
    ],
    [
      "a schematic with an outcome",
      { ...of("deliver"), origin: "schematic", step: undefined },
      /shows no outcome/,
    ],
    [
      "a schematic with a tick",
      { ...of("verify"), origin: "schematic", step: undefined, outcome: "planned" },
      /nothing that happened/,
    ],
  ];
  it.each(cases)("%s", (_name, def, why) => {
    expect(refused(def)).toThrow(why);
  });
});

describe("what a scene looks like", () => {
  it("lies at its receiver only where it was passed on", () => {
    const status = Object.fromEntries([...hero, ...blocks].map((s) => [s.id, lineOf(s).status]));
    expect(status).toEqual({
      plan: "done",
      build: "done",
      stop: "stopped",
      return: "done",
      verify: "done",
      deliver: "done",
      context: "done",
      governed: "stopped",
      intelligence: "planned",
      delivery: "done",
      recovery: "unproven",
      interoperability: "done",
    });
    expect(lineOf(hero[3] as (typeof hero)[number]).way).toBe("back");
  });
  it("a tick only on the check that passed; none on a pull request that waits, or on work in a check", () => {
    const ticked = [...hero, ...blocks].filter((s) => VERBS[s.verb].mark === "pass");
    expect(ticked.map((s) => [s.id, s.outcome])).toEqual([["verify", "complete"]]);
  });
  it("an id the page does not know shows nothing that happened", () => {
    const l = lineOf(UNKNOWN_SCENE);
    expect([l.status, l.verb, l.from.face, l.to.face]).toEqual(["unproven", "hold", null, null]);
  });
  it("a face is the record's runner; the person, the repository and the checks have none", () => {
    for (const s of [...hero, ...blocks])
      for (const [p, e] of [
        [s.from, lineOf(s).from],
        [s.to, lineOf(s).to],
      ] as const)
        expect([s.id, !!e.face]).toEqual([s.id, p.kind === "agent" && !!p.runner]);
  });
  it("every step uses something the repository keeps, every outcome has a word, every prop a verb", () => {
    for (const s of hero) expect(CONTEXT.uses[s.id]?.length, s.id).toBeGreaterThan(0);
    for (const s of [...hero, ...blocks]) expect(OUTCOMES[s.outcome]).toBeTruthy();
    for (const v of Object.values(VERBS)) expect(v.from in PROPS && v.to in PROPS).toBe(true);
  });
  it("says what is left to the person: a pull request is not a merge", () => {
    const deliver = hero.at(-1);
    expect(deliver?.next).toBe("You review and merge. Comforge never merges.");
    // Nor what the documents deny: no exactly-once, no merge, no approval, no claim for every client.
    for (const s of [...hero, ...blocks])
      expect(`${s.text} ${s.next ?? ""}`).not.toMatch(
        /accepted|guarantee|always|automatic|twice|exactly once|whichever|any client/i,
      );
  });
});
