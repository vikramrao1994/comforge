import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openContext } from "../src/context.ts";
import { expectationHints, shellQuote } from "../src/tdd/policy.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// Test identities that contain commas. `--expect A,B` keeps its comma-separated meaning;
// `--expect-test ID` (repeatable) is one full identity each, verbatim. Through the real CLI argv
// and a real `bun test` runner. The fixture is a sanitized form of a consumer's navigation test.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-501";
const TITLE = "navigation > keeps icons aligned, including archives";

async function started(navBase = false) {
  world = createWorld({
    config: baseConfig({
      workflow: {
        tdd: {
          mode: "enforce",
          testPaths: ["test/**"],
          runner: {
            kind: "bun",
            run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
          },
        },
      },
    }),
  });
  if (navBase) {
    // On the base branch: RED is then an assertion failure, not a missing module.
    world.commitFile(world.primary, "src/nav.ts", NAV_BASE, "nav baseline");
    world.sh(world.primary, "git", "push", "--quiet", "origin", "main");
  }
  const issue = world.specIssue(TICKET);
  const r = await world.cli(["start", TICKET, "--issue", String(issue), "--no-provision"]);
  expect(r.code).toBe(0);
  return r.json.checkout as string;
}
const write = (dir: string, file: string, content: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), content);
};
const NAV_TEST = `import { describe, expect, test } from "bun:test";
import { items } from "../src/nav.ts";
describe("navigation", () => {
  test("keeps icons aligned, including archives", () => {
    expect(items().map((i) => i.icon)).toEqual(["home", "camera"]);
  });
});
`;
const NAV_BASE = 'export const items = () => [{ icon: "home" }];\n';
const NAV_IMPL = 'export const items = () => [{ icon: "home" }, { icon: "camera" }];\n';
const REASON = "the expectation was split at the title's comma";
const stored = async () => (await openContext(world.rt()).state.get(TICKET))?.tdd;
const begin = (...extra: string[]) =>
  world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1", ...extra]);

describe("a test title with commas", () => {
  test("before: a comma list splits it and RED is refused, with a hint; after: --expect-test passes RED and GREEN", async () => {
    const checkout = await started(true);
    // The pre-existing syntax, unchanged: split at the comma into two expectations.
    expect((await begin("--expect", TITLE)).code).toBe(0);
    expect((await stored())?.cycles[0]?.expect).toEqual([
      "navigation > keeps icons aligned",
      " including archives",
    ]);
    write(checkout, "test/nav.test.ts", NAV_TEST);
    const split = await world.cli(["tdd", "red", TICKET]);
    expect([split.code, split.json.detail.reason]).toEqual([1, "tdd-invalid-red-evidence"]);
    // The real failure is still reported as unrelated: exact matching is unchanged.
    expect(split.json.detail.problems.join("\n")).toContain("unrelated failures");
    expect(split.json.detail.hints).toHaveLength(1);
    expect(split.json.detail.hints[0]).toContain("--expect-test");
    expect(split.json.detail.hints[0]).toContain(shellQuote(TITLE));

    // No evidence was accepted, so the expectation is corrected without authority.
    const reset = await world.cli([
      "tdd",
      "reset",
      TICKET,
      "--reason",
      REASON,
      "--expect-test",
      TITLE,
    ]);
    expect(reset.code).toBe(0);
    expect(reset.json.corrected.expect.to).toEqual([TITLE]);
    const red = await world.cli(["tdd", "red", TICKET]);
    expect([red.code, red.json.classification]).toEqual([0, "accepted"]);
    expect(red.json.tests).toEqual([expect.stringContaining(TITLE)]);
    expect(red.json.hints).toBeUndefined();

    write(checkout, "src/nav.ts", NAV_IMPL);
    const green = await world.cli(["tdd", "green", TICKET]);
    expect([green.code, green.json.classification]).toEqual([0, "accepted"]);

    // A verified cycle's expectations stay what its evidence proved.
    const refused = await world.cli([
      "tdd",
      "reset",
      TICKET,
      "--reason",
      REASON,
      "--expect-test",
      "other",
    ]);
    expect([refused.code, refused.json.detail.reason]).toEqual([1, "tdd-phase-transition-denied"]);
  }, 120_000);

  test("an unrelated failure is still refused, and gets no hint", async () => {
    const checkout = await started(true);
    expect((await begin("--expect-test", TITLE)).code).toBe(0);
    write(
      checkout,
      "test/nav.test.ts",
      `${NAV_TEST}test("footer, unrelated", () => { expect(1).toBe(2); });\n`,
    );
    const red = await world.cli(["tdd", "red", TICKET]);
    expect([red.code, red.json.detail.reason]).toEqual([1, "tdd-invalid-red-evidence"]);
    expect(red.json.detail.problems.join("\n")).toContain("unrelated failures: ");
    expect(red.json.detail.problems.join("\n")).toContain("footer, unrelated");
    expect(red.json.detail.hints).toBeUndefined();
  }, 120_000);
});

describe("argument syntax", () => {
  test.each([
    ["legacy single", ["--expect", "adds"], ["adds"]],
    ["legacy comma list", ["--expect", "adds,subtracts"], ["adds", "subtracts"]],
    ["one literal with commas", ["--expect-test", TITLE], [TITLE]],
    ["several literals", ["--expect-test", "a, b", "--expect-test", "c, d"], ["a, b", "c, d"]],
    [
      "quotes, Unicode and punctuation, verbatim",
      ["--expect-test", `say "hi", it's ok; (ünï) — done > 100%`],
      [`say "hi", it's ok; (ünï) — done > 100%`],
    ],
    [
      "a value starting with -- in the = form",
      ["--expect-test=--strict, mode"],
      ["--strict, mode"],
    ],
    [
      "both: the comma list first",
      ["--expect-test", "x, y", "--expect", "a,b"],
      ["a", "b", "x, y"],
    ],
    ["duplicates are kept once, as before", ["--expect", "a", "--expect-test", "a"], ["a"]],
  ])("%s", async (_name, args, stored_) => {
    await started();
    const r = await begin(...(args as string[]));
    expect(r.code).toBe(0);
    expect((await stored())?.cycles[0]?.expect).toEqual(stored_ as string[]);
  });

  test.each([
    ["empty", ["--expect-test", ""]],
    ["blank", ["--expect-test", "   "]],
    ["no value", ["--expect-test"]],
    ["a flag as the value", ["--expect-test", "--allow-missing"]],
    ["too long", ["--expect-test", "x".repeat(301)]],
  ])("%s is refused and nothing is written", async (_name, args) => {
    await started();
    const r = await begin(...(args as string[]));
    expect([r.code, r.json.error]).toEqual([2, "usage"]);
    expect((await stored())?.cycles).toEqual([]);
  });

  test("--expect-test is refused by actions that do not read expectations", async () => {
    await started();
    await begin("--expect", "adds");
    const r = await world.cli(["tdd", "red", TICKET, "--expect-test", "adds"]);
    expect([r.code, r.json.error]).toEqual([2, "usage"]);
    expect(r.json.message).toContain("--expect");
  });

  test('reset: omitted keeps, --expect-test replaces, and --expect "" still empties', async () => {
    await started();
    await begin("--expect", "a");
    await world.cli(["tdd", "reset", TICKET, "--reason", REASON]);
    expect((await stored())?.cycles.at(-1)?.expect).toEqual(["a"]);
    await world.cli(["tdd", "reset", TICKET, "--reason", REASON, "--expect-test", "a, b"]);
    expect((await stored())?.cycles.at(-1)?.expect).toEqual(["a, b"]);
    // Enforce refuses an empty list, as before.
    const empty = await world.cli(["tdd", "reset", TICKET, "--reason", REASON, "--expect", ""]);
    expect(empty.code).not.toBe(0);
  });
});

describe("hints", () => {
  test("only an exact rejoin at a comma is hinted; bounded", () => {
    const tests = [{ id: "file > a, b, c" }, { id: "file > d" }];
    expect(expectationHints(["a", " b", " c"], tests)).toHaveLength(1);
    expect(expectationHints(["a", "b"], tests)).toEqual([]); // "a,b" is not "a, b"
    expect(expectationHints(["d"], tests)).toEqual([]);
    expect(expectationHints(["file > a", " b", " c"], tests)[0]).toContain("'file > a, b, c'");
    const many = Array.from({ length: 10 }, (_, i) => [`t${i}`, ` x${i}`]).flat();
    const ids = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}, x${i}` }));
    expect(expectationHints(many, ids)).toHaveLength(3);
  });
  test("shell quoting survives single quotes", () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});
