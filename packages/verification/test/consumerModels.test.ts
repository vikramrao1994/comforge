import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { containment } from "../src/containment.ts";
import {
  buildModelEngine,
  chooseEngine,
  compareModelReports,
  createModelEngine,
  ENGINE,
  isCurrent,
  MODEL_RUN_SCHEMA,
  type ModelReport,
  modelDigest,
  modelExitStatus,
  modelInputDigest,
  modelRunOutcome,
  packageProblem,
  packDigest,
  parseModels,
  readEngines,
  readEvidence,
  readModelRun,
  readModels,
  readSources,
  removeStages,
  sourceDigest,
  walkReference,
} from "../src/index.ts";
import {
  asking,
  checkout,
  DOWNLOAD,
  EXAMPLE,
  enginesFile,
  MODELS_TEXT,
  PACK,
  registration,
  sourceOf,
} from "./consumer.ts";
import { digest, HEAD, limits, place, scripted } from "./fixtures.ts";

process.env.TMPDIR = place();

/** Sets one value deep in a parsed file. */
// biome-ignore lint/suspicious/noExplicitAny: a path walks through any JSON
function put(file: any, where: string, value: unknown): void {
  const keys = where.split(".");
  const last = keys.pop() as string;
  keys.reduce((x, k) => x[k], file)[last] = value;
}

describe("what a repository says of its models", () => {
  // biome-ignore lint/suspicious/noExplicitAny: a test spoils any part of it
  const after = (spoil: (file: any) => void) => {
    const file = JSON.parse(MODELS_TEXT);
    spoil(file);
    const read = parseModels(JSON.stringify(file));
    return read.ok ? "accepted" : read.problem;
  };

  test("the example is accepted, and its digests follow its content", () => {
    expect(after(() => {})).toBe("accepted");
    const other = { ...PACK, models: PACK.models.slice(0, 1) };
    expect(packDigest(other)).not.toBe(packDigest(PACK));
  });

  test("ids: twice, outside the namespace, reserved, without a version", () => {
    expect(after((f) => f.packs[0].models.push(f.packs[0].models[0]))).toContain("there twice");
    expect(after((f) => put(f, "packs.0.models.0.id", "other-download/v1"))).toContain(
      "outside its",
    );
    for (const id of ["acme-download", "acme-download/v0", "acme-../v1", "Acme-x/v1"])
      expect(after((f) => put(f, "packs.0.models.0.id", id))).toContain("models.0.id");
    for (const n of ["policy", "graph", "dispatcher", "comforge", "graph-policy"])
      expect(after((f) => put(f, "packs.0.namespace", n))).toContain("reserved");
    // Nobody can take the id of a built-in model, with whatever namespace.
    expect(after((f) => put(f, "packs.0.models.0.id", "graph-policy/v1"))).toContain("outside its");
  });

  test("namespaces that cannot be told apart, and one engine described in two ways", () => {
    const second = (over: object) => (f: { packs: object[] }) =>
      f.packs.push({ ...JSON.parse(MODELS_TEXT).packs[0], ...over });
    expect(after(second({}))).toContain("acme is there twice");
    expect(after(second({ namespace: "acme-two" }))).toContain("cannot be told apart");
    expect(
      after(
        second({ namespace: "beta", engine: { ...PACK.engine, version: "2.0.0" }, models: [] }),
      ),
    ).toContain("packs.1.models");
    const model = { ...PACK.models[0], id: "beta-x/v1" };
    expect(
      after(
        second({
          namespace: "beta",
          engine: { ...PACK.engine, version: "2.0.0" },
          models: [model],
        }),
      ),
    ).toContain("described in two ways");
  });

  test("guards: an unknown invariant, none, and only redundant ones", () => {
    expect(after((f) => put(f, "packs.0.models.0.guards.owner", "no-such"))).toContain(
      "no invariant",
    );
    expect(after((f) => put(f, "packs.0.models.0.guards", {}))).toContain("1 to 64");
    expect(after((f) => put(f, "packs.0.models.0.guards", { owner: "redundant" }))).toContain(
      "nothing shows that it can fail",
    );
    expect(after((f) => f.packs[0].models[0].invariants.push("redundant"))).toContain("redundant");
  });

  test("nothing but a description: no path out, no program, no limits, no credential, no control character", () => {
    for (const source of ["../x", "/etc", "a/../../b", "a//b", ".", "a\\b", "~/x/", ""])
      expect(after((f) => put(f, "packs.0.engine.source", source))).toContain("engine.source");
    for (const extra of ["path", "command", "sha256", "env"])
      expect(after((f) => put(f, `packs.0.engine.${extra}`, "/bin/sh"))).toContain(
        "nrecognized key",
      );
    expect(after((f) => put(f, "packs.0.models.0.limits", {}))).toContain("nrecognized key");
    expect(after((f) => put(f, "packs.0.models.0.says", "a\u001b[2J"))).toContain("plain text");
    expect(after((f) => put(f, "packs.0.models.0.says", "a\u202eb"))).toContain("plain text");
    expect(after((f) => put(f, "packs.0.models.0.says", `AKIA${"A".repeat(16)}`))).toContain(
      "credential",
    );
    expect(after((f) => put(f, "packs.0.models.0.bounds", { n: -1 }))).toContain("bounds");
    expect(after((f) => put(f, "schema", "comforge-models/v2"))).toContain("schema");
    expect(parseModels("{").ok).toBe(false);
    expect(parseModels(" ".repeat(300_000)).ok).toBe(false);
  });

  test("sources: every file counts, links and missing parts are refused", () => {
    const dir = checkout();
    const before = sourceOf(dir);
    writeFileSync(path.join(dir, "models/src/more.blood"), "namespace acme\n");
    expect(sourceOf(dir)).not.toBe(before);
    expect(sourceDigest("acme.other", readSources(dir, "models"))).not.toBe(sourceOf(dir));
    symlinkSync("/etc/hosts", path.join(dir, "models/src/link.blood"));
    expect(() => readSources(dir, "models")).toThrow("not a plain file");
    rmSync(path.join(dir, "models/src/link.blood"));
    symlinkSync(path.join(dir, "models"), path.join(dir, "elsewhere"));
    expect(() => readSources(dir, "elsewhere")).toThrow("behind a link");
    expect(() => readSources(dir, "../models")).toThrow();
  });
});

describe("which engine answers is the owner's word", () => {
  test("by its name and by the sources it was built from; there is never another one instead", () => {
    const source = sourceOf(EXAMPLE);
    const a = registration();
    const b = registration({ source: "b".repeat(64), path: "/opt/b" });
    const other = registration({ id: "other-models" });
    expect(chooseEngine([b, other, a], PACK, source)).toEqual({ ok: true, engine: a });
    expect(chooseEngine([other], PACK, source)).toMatchObject({ reason: "engine-missing" });
    expect(chooseEngine([b], PACK, source)).toMatchObject({ reason: "engine-stale" });
    const no = (over: object) => chooseEngine([registration(over)], PACK, source);
    expect(no({ namespaces: ["beta"] })).toMatchObject({ reason: "not-permitted" });
    expect(no({ packs: ["c".repeat(64)] })).toMatchObject({ reason: "not-permitted" });
    expect(no({ packs: [packDigest(PACK)] })).toMatchObject({ ok: true });
  });

  test("a file that somebody else could have written, or that is in the repository, is refused", () => {
    const dir = place();
    const file = enginesFile([registration()], dir);
    expect(readEngines(file, null).state).toBe("read");
    expect(readEngines(path.join(dir, "none"), null).state).toBe("none");
    expect(readEngines(file, dir)).toMatchObject({ state: "refused" });
    // The engine in the repository, also behind a link.
    const repo = place();
    const link = path.join(place(), "link");
    symlinkSync(repo, link);
    const inside = enginesFile([registration({ path: path.join(link, "engine") })]);
    expect(readEngines(inside, repo)).toMatchObject({ state: "refused" });
    chmodSync(file, 0o666);
    expect(readEngines(file, null)).toMatchObject({ state: "refused" });
    for (const bad of [
      [registration(), registration({ path: "/opt/again" })],
      [registration({ path: "engine" })],
      [{ ...registration(), arguments: ["-c"] }],
      [registration({ namespaces: [] })],
    ])
      expect(readEngines(enginesFile(bad), null)).toMatchObject({ state: "refused" });
    // Containment is required unless the owner says otherwise.
    const { containment: _, ...plain } = registration();
    const read = readEngines(enginesFile([plain]), null);
    expect(read.state === "read" && read.engines[0]?.containment).toBe("required");
  });

  test("without one, with stale sources, without permission or containment: an error, and nothing is started", async () => {
    let started = 0;
    const run = async () => {
      started++;
      return { stopped: null, detail: "", stdout: "" };
    };
    const reason = async (engines: unknown[]) => {
      const r = await asking(undefined, { run, enginesFile: enginesFile(engines) });
      expect(r.engine.containment).toBeNull();
      expect(modelExitStatus([r])).toBe(4);
      return `${r.outcome} ${r.reason}`;
    };
    expect(await reason([])).toBe("error engine-missing");
    expect(await reason([registration({ source: "1".repeat(64) })])).toBe("error engine-stale");
    expect(await reason([registration({ namespaces: ["beta"] })])).toBe("error not-permitted");
    expect(await reason([registration({ containment: "required" })])).toBe(
      "unsupported not-contained",
    );
    expect(started).toBe(0);
  });
});

describe("what counts as a proof of a consumer's model", () => {
  test("a whole walk, something allowed and refused, and every guard as declared", async () => {
    const r = await asking();
    expect(r).toMatchObject({ outcome: "proved", reason: null, complete: true, states: 10 });
    expect(r.guards.map((g) => [g.name, g.outcome, g.property, g.ok])).toEqual([
      ["owner", "counterexample", "sent-to-somebody-else", true],
      ["expiry-at-look", "proved", null, true],
      ["expiry-at-send", "counterexample", "sent-after-expiry", true],
      ["taken-once", "counterexample", "sent-twice", true],
    ]);
    expect([modelExitStatus([r]), modelRunOutcome([r])]).toEqual([0, "proved"]);
    expect(modelExitStatus([])).toBe(4);
  });

  test("a guard whose loss nobody notices, or that breaks something else, is a disagreement: exit 1", async () => {
    const only = (weaken: number, body: object) =>
      asking((a) => (a.weaken === weaken ? { ...body } : {}));
    const quiet = { outcome: "proved", property: "", witness: [] };
    const cases = [
      await only(4, quiet),
      await only(1, { property: "custom:sent-twice" }),
      // Said to be redundant, and needed.
      await only(2, {
        outcome: "counterexample",
        property: "custom:sent-twice",
        witness: [{ action: "", state: "{}" }],
      }),
    ];
    for (const r of cases) {
      expect([r.outcome, r.reason]).toEqual(["inconclusive", "guard-not-noticed"]);
      expect([modelExitStatus([r]), modelRunOutcome([r])]).toEqual([1, "disagreement"]);
    }
    const open = await asking((a) =>
      a.weaken === 3 ? { stopped: "timeout", detail: "no answer" } : {},
    );
    expect([open.outcome, open.reason, modelExitStatus([open])]).toEqual([
      "inconclusive",
      "guard-unresolved",
      4,
    ]);
  });

  test("a counterexample of the model itself is told with its steps, and its guards are not asked about", async () => {
    let asked = 0;
    const r = await asking(() => {
      asked++;
      return {
        outcome: "counterexample",
        property: "sent-twice",
        witness: [
          { action: "", state: '{"sent":0}' },
          { action: "twice", state: '{"sent":2}' },
        ],
      };
    });
    expect(asked).toBe(1);
    expect(r).toMatchObject({
      outcome: "counterexample",
      property: "sent-twice",
      complete: false,
      guards: [],
      witness: [{ state: { sent: 0 } }, { action: "twice", state: { sent: 2 } }],
    });
    expect(modelExitStatus([r, await asking()])).toBe(1);
  });

  test("an answer that does not fit its question, or itself, is no proof", async () => {
    const cases: [object | string, string, string][] = [
      ["not json", "error", "malformed-reply"],
      ["null", "error", "malformed-reply"],
      [{ protocol: 2 }, "error", "malformed-reply"],
      [{ more: 1 }, "error", "malformed-reply"],
      [{ id: "x" }, "error", "identity-mismatch"],
      [{ model: "acme-quota/v1" }, "error", "identity-mismatch"],
      [{ engine: "9.9.9" }, "error", "engine-incompatible"],
      [{ guards: ["owner"] }, "error", "guard-mismatch"],
      [
        { guards: ["owner", "expiry-at-look", "expiry-at-send", "taken-once", "more"] },
        "error",
        "guard-mismatch",
      ],
      [
        { guards: ["owner", "owner", "expiry-at-look", "expiry-at-send", "taken-once"] },
        "error",
        "guard-mismatch",
      ],
      [{ property: "custom:sent-twice" }, "error", "malformed-reply"],
      [{ witness: [{ action: "", state: "{}" }] }, "error", "malformed-reply"],
      [{ reason: "well" }, "error", "malformed-reply"],
      [{ allowed: 11 }, "error", "malformed-reply"],
      [{ outcome: "counterexample", property: "sent-twice" }, "error", "malformed-reply"],
      [
        {
          outcome: "counterexample",
          property: "custom:unheard-of",
          witness: [{ action: "", state: "{}" }],
        },
        "error",
        "malformed-reply",
      ],
      [
        {
          outcome: "counterexample",
          property: "sent-twice",
          witness: [{ action: "", state: "no json" }],
        },
        "error",
        "malformed-reply",
      ],
      [{ allowed: 0 }, "inconclusive", "empty-subject"],
      [{ refused: 0 }, "inconclusive", "empty-subject"],
      [{ states: 101 }, "inconclusive", "state-limit"],
      [{ outcome: "inconclusive", states: 100 }, "inconclusive", "state-limit"],
      [{ outcome: "unsupported" }, "unsupported", "unsupported-semantics"],
      [{ outcome: "error" }, "error", "malformed-reply"],
      [{ stopped: "timeout", detail: "" }, "inconclusive", "timeout"],
      [{ stopped: "memory-limit", detail: "" }, "inconclusive", "memory-limit"],
      [{ stopped: "cancelled", detail: "" }, "inconclusive", "cancelled"],
      [{ stopped: "engine-crashed", detail: "" }, "error", "engine-crashed"],
      [{ stopped: "engine-changed", detail: "" }, "error", "engine-changed"],
    ];
    for (const [body, outcome, reason] of cases) {
      const r = await asking(() => body as Record<string, unknown>, { limits: { maxStates: 100 } });
      expect([body, r.outcome, r.reason, r.complete, modelExitStatus([r])]).toEqual([
        body,
        outcome as never,
        reason as never,
        false,
        4,
      ]);
    }
    // One that answers for another guard than it was asked about.
    let first = "";
    const swapped = await asking((a) => {
      if (a.weaken === 0) return {};
      first ||= a.id;
      return { id: first };
    });
    expect(swapped.reason).toBe("guard-unresolved");
  });

  test("a report is of one commit, model, source and limit; time and memory are not part of what it says", async () => {
    const r = await asking();
    const now = { head: HEAD, inputDigest: r.inputDigest, engineSha256: "0".repeat(64) };
    expect(isCurrent(r, now)).toBe(true);
    expect(isCurrent(r, { ...now, head: "b".repeat(40) })).toBe(false);
    expect((await asking(undefined, { limits: { maxStates: 99 } })).inputDigest).not.toBe(
      r.inputDigest,
    );
    const slow = { ...r, resources: { elapsedMs: 9, totalMs: 99, peakMiB: 7 } };
    expect(compareModelReports(r, slow)).toEqual([]);
    expect(compareModelReports(r, await asking(() => ({ states: 11 })))).toContain("states");
  });
});

describe("somebody else's report", () => {
  const file = (results: ModelReport[], over: object = {}) => ({
    schema: MODEL_RUN_SCHEMA,
    action: "check",
    scope: "consumer",
    state: "completed",
    head: HEAD,
    advisory: true,
    outcome: modelRunOutcome(results),
    notAsked: ["acme-quota/v1"],
    results,
    ...over,
  });

  test("is read as a claim, with its own bounds, engine and guards", async () => {
    const read = readEvidence(JSON.stringify(file([await asking()])), "b".repeat(40));
    expect(read).toMatchObject({
      state: "read",
      standing: "claimed-by-the-file",
      repository: "acme/widgets",
      current: false,
      engine: null,
      questions: [
        {
          scope: "consumer",
          model: DOWNLOAD,
          claims: "proved",
          bounds: null,
          consumer: {
            namespace: "acme",
            bounds: { links: 1, requests: 2 },
            guards: { caught: 3, redundant: 1, open: [], declared: 4 },
          },
        },
      ],
    });
  });

  test("is refused when anything in it contradicts the rest", async () => {
    const good = await asking();
    const bad = await asking(() => ({
      outcome: "counterexample",
      property: "sent-twice",
      witness: [
        { action: "", state: "{}" },
        { action: "x", state: "{}" },
      ],
    }));
    const missed = await asking((a) =>
      a.weaken === 4 ? { outcome: "proved", property: "", witness: [] } : {},
    );
    for (const r of [good, bad, missed])
      expect(readModelRun(file([r]))).toMatchObject({ ok: true });
    const stopped = await asking(() => ({ stopped: "timeout", detail: "" }));
    expect(readModelRun(file([stopped]))).toMatchObject({ ok: true });

    const guard = (expected: string, over: object): ModelReport => ({
      ...good,
      guards: good.guards.map((g) => (g.expected === expected ? { ...g, ...over } : g)),
    });
    /** A proof of a model that no description may have, with digests that fit. */
    const posing = (over: Partial<ModelReport["model"]>, namespace: string): ModelReport => {
      const model = { ...good.model, ...over };
      const template = good.guards[0] as ModelReport["guards"][number];
      const r: ModelReport = {
        ...good,
        namespace,
        model,
        modelDigest: modelDigest(model),
        guards: Object.entries(model.guards).map(([name, expected]) =>
          expected === "redundant"
            ? { ...template, name, expected, outcome: "proved", property: null, steps: 0 }
            : { ...template, name, expected, property: expected },
        ),
      };
      return { ...r, inputDigest: modelInputDigest(r) };
    };
    const [g0, ...rest] = good.guards;
    const forged: [string, object][] = [
      ["another outcome", file([bad], { outcome: "proved" })],
      ["a disagreement called a proof", file([{ ...missed, outcome: "proved", reason: null }])],
      ["no steps", file([{ ...bad, witness: [] }])],
      ["a counterexample called a proof", file([{ ...bad, outcome: "proved" }])],
      ["a limit called a proof", file([{ ...stopped, outcome: "proved", reason: null }])],
      ["other bounds", file([{ ...good, model: { ...good.model, bounds: { links: 9 } } }])],
      ["another commit", file([{ ...good, head: "b".repeat(40) }], { head: "b".repeat(40) })],
      ["another limit", file([{ ...good, limits: limits({ maxStates: 5 }) }])],
      ["other sources", file([{ ...good, sourceDigest: "1".repeat(64) }])],
      ["another namespace", file([{ ...good, namespace: "beta" }])],
      ["a guard left out", file([{ ...good, guards: rest }])],
      ["no guards", file([{ ...good, guards: [] }])],
      [
        "a guard judged wrongly",
        file([{ ...good, guards: [{ ...g0, ok: false }, ...rest] as never }]),
      ],
      ["nothing refused", file([{ ...good, refused: 0 }])],
      ["no states", file([{ ...good, states: 0 }])],
      ["no engine", file([{ ...good, engine: { ...good.engine, sha256: null } }])],
      ["other words", file([{ ...good, detail: "the code is safe" }])],
      ["not whole", file([{ ...good, complete: false }])],
      ["twice", file([good, good])],
      ["asked and not asked", file([good], { notAsked: [DOWNLOAD] })],
      ["something more", file([good], { approved: true })],
      ["an authority", file([good], { advisory: false })],
      // What a review of the first version found to be accepted.
      ["a guard proved without a state", file([guard("redundant", { states: 0 })])],
      ["a guard proved at a limit", file([guard("redundant", { reason: "timeout" })])],
      [
        "a guard found by a crash",
        file([guard("sent-twice", { reason: "engine-crashed", states: 0, steps: 0 })]),
      ],
      ["a guard with more states than allowed", file([guard("sent-twice", { states: 9e9 })])],
      ["deeper than its states", file([{ ...good, depth: 1e9 }])],
      ["a counterexample without an engine", file([{ ...bad, reason: "engine-missing" }])],
      ["a missing engine that ran", file([{ ...stopped, reason: "engine-missing", states: 3 }])],
      ["guards that nobody asked about", file([{ ...stopped, reason: "guard-not-noticed" }])],
      ["only redundant guards", file([posing({ guards: { x: "redundant" } }, "acme")])],
      ["a model of Comforge", file([posing({ id: "dispatcher-lifecycle/v1" }, "dispatcher")])],
      [
        "an invariant twice",
        file([posing({ invariants: ["a", "a"], guards: { x: "a" } }, "acme")]),
      ],
      ["nothing", file([])],
    ];
    for (const [what, f] of forged)
      expect([what, readEvidence(JSON.stringify(f)).state]).toEqual([what, "unreadable"]);
  });
});

describe("what a review of the first version found", () => {
  test("an engine cannot draw lines or turn text around in what a terminal shows", async () => {
    for (const reason of ["x\n  acme-download/v1: proved", "a\u009b2J", "a\u202eb"]) {
      const r = await asking(() => ({ outcome: "unsupported", reason }));
      expect([r.reason, /[\n\u009b\u202e]/.test(r.detail)]).toEqual(["malformed-reply", false]);
    }
    const state = await asking(() => ({
      outcome: "counterexample",
      property: "sent-twice",
      witness: [{ action: "", state: JSON.stringify({ x: "\u001b[2J" }) }],
    }));
    expect(state.reason).toBe("malformed-reply");
  });
  test("a counterexample with impossible numbers is none, also of a guard", async () => {
    for (const over of [{ states: 0 }, { states: 9e9 }, { depth: 9e9 }]) {
      const r = await asking((a) => (a.weaken === 4 ? over : {}));
      expect([over, r.outcome, r.reason]).toEqual([over, "inconclusive", "guard-unresolved"]);
      expect(r.detail).toContain("taken-once (malformed-reply)");
    }
    expect((await asking(() => ({ depth: 11 }))).reason).toBe("malformed-reply");
  });
  test("an author of an engine is told what does not fit, and which limit it was not", async () => {
    const detail = async (over: object) => (await asking(() => ({ ...over }))).detail;
    expect(await detail({ more: 1 })).toContain("more");
    expect(await detail({ property: null })).toContain("property");
    expect(await detail({ guards: ["taken_once"] })).toContain("guards.0");
    const own = await asking(() => ({ outcome: "inconclusive", reason: "I gave up" }));
    expect([own.reason, own.detail]).toEqual(["no-verdict", "I gave up"]);
  });
  test("the owner is told which file, and what is wrong in it", async () => {
    const said = async (enginesFile_: string) =>
      (await asking(undefined, { enginesFile: enginesFile_ })).detail;
    expect(await said("/nonexistent/engines.json")).toContain("/nonexistent/engines.json does not");
    expect(await said(enginesFile([registration({ sha256: "x" })]))).toContain("engines.0.sha256");
    expect(await said(enginesFile([registration(), registration()]))).toContain("there twice");
  });
  test("a description behind a link, or too large, is not read", () => {
    const dir = checkout();
    const file = path.join(dir, "comforge.models.json");
    rmSync(file);
    expect(readModels(dir)).toBeNull();
    symlinkSync("/dev/random", file);
    expect(readModels(dir)?.read).toMatchObject({ ok: false });
    rmSync(file);
    writeFileSync(file, " ".repeat(300_000));
    expect(readModels(dir)?.read).toMatchObject({ ok: false });
  });
  test("an engine in another language needs none of Blood's files; hidden files are no sources", () => {
    const dir = place();
    mkdirSync(path.join(dir, "engine"));
    writeFileSync(path.join(dir, "engine/engine.c"), "int main() {}\n");
    const before = sourceDigest(undefined, readSources(dir, "engine"));
    writeFileSync(path.join(dir, "engine/.DS_Store"), "x");
    expect(sourceDigest(undefined, readSources(dir, "engine"))).toBe(before);
  });
  test("a run that asked nothing says so to a reader", () => {
    const run = { schema: MODEL_RUN_SCHEMA, action: "check", state: "unknown-model", results: [] };
    expect(readEvidence(JSON.stringify(run))).toEqual({
      state: "unreadable",
      why: "nothing was asked in that run: unknown-model",
    });
  });
});

describe("building an engine", () => {
  const build = (over: Partial<Parameters<typeof buildModelEngine>[0]> = {}) => {
    const r = buildModelEngine({
      checkout: EXAMPLE,
      packs: [PACK],
      archive: path.join(EXAMPLE, "comforge.models.json"),
      out: path.join(place(), "engine"),
      platform: "linux-x64",
      ...over,
    });
    return r.ok ? "built" : r.problem;
  };
  test("only with the pinned compiler, and never into the repository", () => {
    expect(build()).toContain("the archive's SHA-256 is");
    expect(build({ platform: "win32-x64" })).toContain("no pinned compiler");
    expect(build({ archive: "/nonexistent" })).toContain("ENOENT");
    expect(build({ out: path.join(EXAMPLE, "models/engine") })).toContain("outside the repository");
    expect(build({ out: "/nonexistent/folder/engine" })).toContain("does not exist");
  });
  test("only a package that asks for standard input and output, and for the pinned checker", () => {
    const at = (f: string) => readFileSync(path.join(EXAMPLE, "models", f), "utf8");
    const [manifest, lock] = [at("package.blood"), at("package.lock")];
    expect(packageProblem(manifest, lock)).toBeNull();
    for (const [from, to] of [
      ["[.Stdio]", "[.Stdio, .Net]"],
      ["[.Stdio]", "[]"],
      ["caps: [.Stdio]", "// caps: [.Stdio]"],
      ["caps: [.Stdio]", "/* caps: [.Stdio] */ caps: [.Fs]"],
      ['name: "acme"', 'name: "a//b", caps: [.Stdio, .Net], note: "x"'],
      ["source: .Blood }", 'source: .Blood }, Dep { name: "more", source: .Git }'],
      ["0.0.25", "0.0.26"],
    ] as const) {
      expect(manifest).toContain(from);
      expect(packageProblem(manifest.replace(from, to), lock)).toContain("caps");
    }
    const second =
      '} LockedDep { url: "http://evil.example/x.git" commit: "eee" hash: "blake3:00" }';
    expect(packageProblem(manifest, lock.replace(/\}/, second))).toContain("pin");
    expect(packageProblem(manifest, lock.replace("anomalyco", "somebody"))).toContain("pin");
    expect(packageProblem(manifest, lock.replace(ENGINE.commit, "0".repeat(40)))).toContain("pin");
    expect(packageProblem(manifest, "")).toContain("pin");
  });
});

/** Real processes: a consumer's engine gets no more than the built-in one. */
describe.skipIf(process.platform === "win32")("a consumer's engine that misbehaves", () => {
  const start = (body: string, over = {}, l = {}, signal?: AbortSignal) => {
    const s = scripted(body);
    const file = enginesFile([registration({ path: s.file, sha256: s.sha256, ...over })]);
    return createModelEngine({ checkout: EXAMPLE, enginesFile: file, containment: "none" }).verify(
      { repository: "acme/widgets", head: HEAD, pack: PACK, model: DOWNLOAD },
      limits(l),
      signal,
    );
  };
  test("changed, crashing, silent, endless, talkative or stopped: each has its reason", async () => {
    const seen = async (r: Promise<ModelReport>) => (await r).reason;
    expect(await seen(start("exit 0", { sha256: "1".repeat(64) }))).toBe("engine-changed");
    expect(await seen(start("exit 0", { path: "/nonexistent/engine" }))).toBe("engine-missing");
    expect(await seen(start("exit 3"))).toBe("engine-crashed");
    expect(await seen(start("exit 0"))).toBe("malformed-reply");
    expect(await seen(start("sleep 30", {}, { timeoutMs: 200 }))).toBe("timeout");
    expect(await seen(start("yes", {}, { maxOutputBytes: 1024 }))).toBe("output-limit");
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    expect(await seen(start("sleep 30", {}, {}, stop.signal))).toBe("cancelled");
  });
  test("it gets no environment, no argument, and nothing it started outlives it", async () => {
    const out = path.join(place(), "seen");
    process.env.COMFORGE_TEST_SECRET = "hidden";
    try {
      await start(
        `env > ${out}; echo "args:$#" >> ${out}; (sleep 1; echo late >> ${out}) & exit 0`,
      );
    } finally {
      delete process.env.COMFORGE_TEST_SECRET;
    }
    await Bun.sleep(1300);
    const seen = readFileSync(out, "utf8");
    expect(seen).toContain("args:0");
    expect(seen).not.toMatch(/hidden|HOME=|late/);
  });
  test.skipIf(containment() === "none")(
    "contained, which is the default, it writes no file: a shell cannot even start",
    async () => {
      const out = path.join(place(), "written");
      const s = scripted(`echo x > ${out}`);
      const file = enginesFile([
        registration({ path: s.file, sha256: s.sha256, containment: "required" }),
      ]);
      const r = await createModelEngine({ checkout: EXAMPLE, enginesFile: file }).verify(
        { repository: "acme/widgets", head: HEAD, pack: PACK, model: DOWNLOAD },
        limits(),
      );
      expect([r.outcome, r.reason, existsSync(out)]).toEqual(["error", "engine-crashed", false]);
      expect(r.engine.containment).toBe(containment());
    },
  );
  test("cleanup", () => removeStages());
});

/** The download model again, from its description, by somebody who does not read Blood. */
type At = "waiting" | "looked" | "over";
interface World {
  at: [At, At];
  foreign: [boolean, boolean];
  taken: boolean;
  expired: boolean;
  sent: number;
  late: boolean;
  toForeign: boolean;
  refused: boolean;
}
const without = (guard: string | null) => ({
  start: [
    {
      at: ["waiting", "waiting"],
      foreign: [false, false],
      taken: false,
      expired: false,
      sent: 0,
      late: false,
      toForeign: false,
      refused: false,
    } as World,
  ],
  next: (w: World) => {
    const out: { action: string; state: World }[] = [];
    const has = (g: string) => g !== guard;
    for (const i of [0, 1] as const) {
      const now = (): World => ({ ...structuredClone(w), refused: false });
      if (w.at[i] === "waiting")
        for (const foreign of [false, true]) {
          const n = now();
          n.refused = (foreign && has("owner")) || (w.expired && has("expiry-at-look"));
          n.at[i] = n.refused ? "over" : "looked";
          n.foreign[i] = foreign;
          out.push({ action: `look ${i}`, state: n });
        }
      if (w.at[i] === "looked") {
        const n = now();
        n.at[i] = "over";
        n.refused = (w.expired && has("expiry-at-send")) || (w.taken && has("taken-once"));
        if (!n.refused) {
          n.taken = true;
          n.sent++;
          n.late ||= w.expired;
          n.toForeign ||= w.foreign[i];
        }
        out.push({ action: `send ${i}`, state: n });
      }
    }
    if (!w.expired)
      out.push({
        action: "expire",
        state: { ...structuredClone(w), expired: true, refused: false },
      });
    return out;
  },
  broken: (w: World) =>
    w.sent > 1
      ? "sent-twice"
      : w.late
        ? "sent-after-expiry"
        : w.toForeign
          ? "sent-to-somebody-else"
          : null,
});

test("the reference walk: the model holds, each guard's loss breaks what is declared, a limit is no proof", () => {
  expect(walkReference(without(null))).toMatchObject({
    outcome: "proved",
    states: 51,
    transitions: 82,
  });
  for (const [guard, breaks] of Object.entries(PACK.models[0]?.guards ?? {}))
    expect([guard, walkReference(without(guard)).property ?? "redundant"]).toEqual([guard, breaks]);
  expect(walkReference(without(null), 50).outcome).toBe("inconclusive");
  expect(walkReference({ start: [], next: () => [], broken: () => null }).outcome).toBe(
    "inconclusive",
  );
});

/**
 * The example's own engine, when COMFORGE_VERIFICATION_TEST_MODELS names it (`comforge verification build`
 * in examples/verification-consumer makes it). Without it these are skipped, and say so.
 */
const built = process.env.COMFORGE_VERIFICATION_TEST_MODELS;
describe.skipIf(!built)("the example in the real engine", () => {
  const engine = (over = {}) => {
    const sha256 = digest(readFileSync(built as string));
    const file = enginesFile([
      registration({ path: built as string, sha256, containment: "required", ...over }),
    ]);
    return createModelEngine({ checkout: EXAMPLE, enginesFile: file });
  };
  const ask = (model: string, l = {}) =>
    engine().verify({ repository: "acme/widgets", head: HEAD, pack: PACK, model }, limits(l));

  test("both models are proved, contained, and agree with the reference walk state for state", async () => {
    const [download, quota] = await Promise.all([ask(DOWNLOAD), ask("acme-quota/v1")]);
    expect([download?.outcome, quota?.outcome]).toEqual(["proved", "proved"]);
    expect(download?.engine.containment).toBe(containment());
    const walked = walkReference(without(null));
    expect([download?.states, download?.transitions]).toEqual([walked.states, walked.transitions]);
    for (const g of download?.guards ?? []) {
      const w = walkReference(without(g.name));
      expect([g.name, g.outcome, g.property, g.steps]).toEqual([
        g.name,
        w.outcome,
        w.property,
        w.steps.length,
      ]);
    }
  });
  test("one state short of the end is no proof, and the same question has the same answer", async () => {
    expect(await ask(DOWNLOAD, { maxStates: 50 })).toMatchObject({
      outcome: "inconclusive",
      reason: "state-limit",
      complete: false,
    });
    expect(compareModelReports(await ask(DOWNLOAD), await ask(DOWNLOAD))).toEqual([]);
  });
});
test.skipIf(!!built)(
  "SKIPPED: the example in its engine; set COMFORGE_VERIFICATION_TEST_MODELS to run it",
  () => {},
);
