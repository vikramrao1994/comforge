import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openContext } from "../src/context.ts";
import { lookupTdd } from "../src/hooks/tdd.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// Correcting and abandoning a cycle that holds no accepted evidence, through
// the real CLI and a real `bun test` runner. Nothing is silently ignored, nothing verified is
// discarded without an owner grant, and abandoning never covers or verifies anything.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-301";
const CLI = path.resolve(import.meta.dir, "..", "src", "cli.ts");

const config = (mode: "observe" | "enforce", authorization?: Record<string, unknown>) =>
  baseConfig({
    workflow: {
      tdd: {
        mode,
        testPaths: ["test/**"],
        runner: {
          kind: "bun",
          run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
        },
      },
    },
    ...(authorization ? { security: { authorization } } : {}),
  });

async function started(mode: "observe" | "enforce" = "enforce") {
  world = createWorld({ config: config(mode) });
  const issue = world.specIssue(TICKET);
  const r = await world.cli(["start", TICKET, "--issue", String(issue), "--no-provision"]);
  expect(r.code).toBe(0);
  return r.json.checkout as string;
}

const write = (dir: string, file: string, content: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), content);
};
const SUM_TEST = `import { expect, test } from "bun:test";
import { sum } from "../src/sum.ts";
test("adds", () => { expect(sum(1, 2)).toBe(3); });
`;
const SUM_IMPL = "export const sum = (a: number, b: number): number => a + b;\n";
const REASON = "the criterion named the wrong test identity";
const begin = (...extra: string[]) =>
  world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1", ...extra]);
const stored = async () => (await openContext(world.rt()).state.get(TICKET))?.tdd;

describe("options are never silently ignored", () => {
  test.each([
    [["tdd", "red", TICKET, "--expect", "x"], "--expect"],
    [["tdd", "green", TICKET, "--allow-missing"], "--allow-missing/--no-allow-missing"],
    [["tdd", "status", TICKET, "--criterion", "AC-2"], "--criterion"],
    [["tdd", "refactor", TICKET, "--reason", REASON], "--reason"],
    [["tdd", "exception", TICKET, "--reason", REASON, "--abandon"], "--abandon"],
    [["tdd", "reset", TICKET, "--reason", REASON, "--accept-dirty"], "--accept-dirty"],
    [["tdd", "reset", TICKET, "--reason", REASON, "--no-op"], "--no-op"],
  ])("%j is refused naming %s", async (args, flag) => {
    await started();
    await begin("--expect", "adds");
    const r = await world.cli(args as string[]);
    expect([r.code, r.json.error]).toEqual([2, "usage"]);
    expect(r.json.message).toContain(flag);
    expect(r.json.message).toContain("nothing was changed");
  });

  test("begin refuses --reason or --grant without --accept-dirty", async () => {
    await started();
    for (const extra of [
      ["--reason", REASON],
      ["--grant", "grant.json"],
    ]) {
      const r = await begin("--expect", "adds", ...extra);
      expect([r.code, r.json.error]).toEqual([2, "usage"]);
    }
    expect((await stored())?.cycles).toEqual([]);
  });

  test("--allow-missing and --no-allow-missing together are refused", async () => {
    await started();
    const r = await begin("--expect", "adds", "--allow-missing", "--no-allow-missing");
    expect([r.code, r.json.error]).toEqual([2, "usage"]);
  });
});

describe("tdd reset corrects an unverified cycle", () => {
  test("--expect and --allow-missing correct the reopened cycle; omission keeps; RED then passes", async () => {
    const checkout = await started();
    await begin("--expect", "subtracts");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    // The expectation is wrong and the missing module is not allowed: RED is rejected twice over.
    const wrong = await world.cli(["tdd", "red", TICKET]);
    expect([wrong.code, wrong.json.detail.reason]).toEqual([1, "tdd-invalid-red-evidence"]);

    const fixed = await world.cli([
      "tdd",
      "reset",
      TICKET,
      "--reason",
      REASON,
      "--expect",
      "adds",
      "--allow-missing",
    ]);
    expect(fixed.code).toBe(0);
    expect(fixed.json).toMatchObject({
      reset: 1,
      cycle: 2,
      phase: "test-authoring",
      authority: { mode: "unverified-cycle" },
      corrected: {
        from: 1,
        expect: { from: ["subtracts"], to: ["adds"] },
        allowMissing: { from: false, to: true },
      },
    });
    // A reset that names nothing to correct keeps both values.
    const again = await world.cli(["tdd", "reset", TICKET, "--reason", REASON]);
    expect(again.json.corrected).toBeUndefined();
    const tdd = await stored();
    expect(tdd?.cycles.map((c) => [c.number, c.outcome ?? null, c.expect, c.allowMissing])).toEqual(
      [
        [1, "reset", ["subtracts"], false],
        [2, "reset", ["adds"], true],
        [3, null, ["adds"], true],
      ],
    );
    // The production baseline is the first cycle's, through every reset.
    expect(tdd?.cycles[2]?.baseline).toEqual(tdd?.cycles[0]?.baseline);

    const red = await world.cli(["tdd", "red", TICKET]);
    expect([red.code, red.json.classification]).toEqual([0, "accepted"]);
  });

  test("--no-allow-missing is an explicit false, and enforce refuses an empty --expect", async () => {
    await started();
    await begin("--expect", "adds", "--allow-missing");
    const off = await world.cli(["tdd", "reset", TICKET, "--reason", REASON, "--no-allow-missing"]);
    expect(off.json.corrected).toEqual({ from: 1, allowMissing: { from: true, to: false } });
    const empty = await world.cli(["tdd", "reset", TICKET, "--reason", REASON, "--expect", ""]);
    expect([empty.code, empty.json.detail.reason]).toEqual([1, "tdd-phase-transition-denied"]);
    expect(empty.json.message).toContain("at least one --expect");
    expect((await stored())?.cycles.length).toBe(2);
  });

  test("a verified cycle's expectations cannot be corrected by a reset, with or without a grant", async () => {
    const checkout = await started();
    await begin("--expect", "adds", "--allow-missing");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    expect((await world.cli(["tdd", "red", TICKET])).code).toBe(0);
    const r = await world.cli([
      "tdd",
      "reset",
      TICKET,
      "--reason",
      REASON,
      "--expect",
      "other",
      "--grant",
      "grant.json",
    ]);
    expect([r.code, r.json.detail.reason]).toEqual([1, "tdd-phase-transition-denied"]);
    expect(r.json.message).toContain("accepted evidence");
    expect((await stored())?.cycles[0]?.phase).toBe("red-verified");
  });
});

describe("tdd reset --abandon", () => {
  test("closes an accidental cycle without authority, verifying and covering nothing", async () => {
    const checkout = await started();
    // Behaviour that already exists (here: next to the test): it passes before any implementation.
    await begin("--expect", "adds");
    write(checkout, "test/sum.test.ts", SUM_TEST.replace("../src/sum.ts", "./sum.ts"));
    write(checkout, "test/sum.ts", SUM_IMPL);
    const red = await world.cli(["tdd", "red", TICKET]);
    expect([red.code, red.json.detail.reason]).toEqual([1, "tdd-invalid-red-evidence"]);
    expect(red.json.detail.problems.join(" ")).toContain("passed before implementation");

    const abandoned = await world.cli(["tdd", "reset", TICKET, "--abandon", "--reason", REASON]);
    expect(abandoned.code).toBe(0);
    expect(abandoned.json).toMatchObject({
      abandoned: 1,
      criterion: "AC-1",
      phase: "test-authoring",
      authority: { mode: "unverified-cycle" },
      verified: false,
      obligations: [expect.stringContaining("AC-1 has no verified cycle")],
    });
    const tdd = await stored();
    const cycle = tdd?.cycles[0];
    // History stays: the rejected attempt, the reason, the transition.
    expect(cycle).toMatchObject({
      outcome: "abandoned",
      phase: "test-authoring",
      abandonment: { reason: REASON, attempts: 1, uncovered: [], phase: "test-authoring" },
    });
    expect(cycle?.evidence.length).toBe(1);
    expect(cycle?.endProduction).toBeUndefined();

    const status = await world.cli(["tdd", "status", TICKET]);
    expect(status.json.tdd).toMatchObject({
      currentCycle: null,
      verifiedCycles: [],
      abandonedCycles: [1],
      excused: [],
    });
    // Replay: nothing is open any more.
    const replay = await world.cli(["tdd", "reset", TICKET, "--abandon", "--reason", REASON]);
    expect([replay.code, replay.json.detail.reason]).toEqual([1, "tdd-phase-transition-denied"]);

    // An abandoned cycle is not a completed one: verify still finds no TDD evidence.
    rmSync(path.join(checkout, "test"), { recursive: true });
    world.commitFile(checkout, "notes.md", "n\n", `docs: notes\n\nTicket: ${TICKET}`);
    const verify = await world.cli(["verify", TICKET]);
    expect([verify.code, verify.json.status]).toEqual([1, "FAIL"]);
    expect(verify.json.tdd.findings.map((f: { message: string }) => f.message)).toContain(
      "no TDD cycle was completed for this initiative",
    );
    // The criterion can be begun again.
    expect((await begin("--expect", "adds")).code).toBe(0);
  });

  test("production written during the cycle stays uncovered after abandonment", async () => {
    const checkout = await started();
    await begin("--expect", "adds");
    write(checkout, "src/sum.ts", SUM_IMPL);
    const r = await world.cli(["tdd", "reset", TICKET, "--abandon", "--reason", REASON]);
    expect(r.json.obligations.join(" ")).toContain("src/sum.ts");
    expect((await stored())?.cycles[0]?.abandonment?.uncovered).toEqual(["src/sum.ts"]);
    // A new cycle still sees it as implementation before RED.
    const again = await begin("--expect", "adds");
    expect([again.code, again.json.detail.reason]).toEqual([1, "tdd-implementation-before-red"]);
    // And the hook keeps denying production writes with no cycle open.
    const lookup = lookupTdd(checkout);
    expect(lookup.kind).toBe("active");
  });

  test("a cycle with accepted evidence cannot be abandoned; earlier verified cycles are untouched", async () => {
    const checkout = await started();
    await begin("--expect", "adds", "--allow-missing");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    expect((await world.cli(["tdd", "red", TICKET])).code).toBe(0);
    const r = await world.cli(["tdd", "reset", TICKET, "--abandon", "--reason", REASON]);
    expect([r.code, r.json.detail.reason]).toEqual([1, "tdd-phase-transition-denied"]);
    expect(r.json.detail.next).toContain("--grant");
    write(checkout, "src/sum.ts", SUM_IMPL);
    expect((await world.cli(["tdd", "green", TICKET])).code).toBe(0);
    expect((await world.cli(["tdd", "refactor", TICKET, "--no-op"])).code).toBe(0);

    // A second, accidental cycle is abandoned; cycle 1 stays verified with its protected tests.
    await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-2", "--expect", "adds"]);
    const before = (await stored())?.cycles[0];
    expect((await world.cli(["tdd", "reset", TICKET, "--abandon", "--reason", REASON])).code).toBe(
      0,
    );
    const after = await stored();
    expect(after?.cycles[0]).toEqual(before);
    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `feat: sum\n\nTicket: ${TICKET}`);
    const verify = await world.cli(["verify", TICKET]);
    expect([verify.code, verify.json.status]).toEqual([0, "PASS"]);
  });

  test("--abandon refuses --expect, --allow-missing and --grant", async () => {
    await started();
    await begin("--expect", "adds");
    for (const extra of [["--expect", "x"], ["--no-allow-missing"], ["--grant", "g.json"]]) {
      const r = await world.cli([
        "tdd",
        "reset",
        TICKET,
        "--abandon",
        "--reason",
        REASON,
        ...extra,
      ]);
      expect([r.code, r.json.error]).toEqual([2, "usage"]);
    }
    expect((await stored())?.cycles[0]?.outcome).toBeUndefined();
  });

  test("observe mode abandons the same way, and only an unverified cycle", async () => {
    const checkout = await started("observe");
    await begin("--expect", "adds");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    const r = await world.cli(["tdd", "reset", TICKET, "--abandon", "--reason", REASON]);
    expect([r.code, r.json.authority.mode]).toEqual([0, "unverified-cycle"]);
  });

  test("competing processes: exactly one abandonment or RED wins the open cycle", async () => {
    const checkout = await started();
    await begin("--expect", "adds", "--allow-missing");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    const run = async (args: string[]) => {
      const p = Bun.spawn(["bun", CLI, ...args, "--json"], {
        cwd: world.primary,
        env: world.env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err, code] = await Promise.all([
        new Response(p.stdout).text(),
        new Response(p.stderr).text(),
        p.exited,
      ]);
      return { code, json: JSON.parse(out || err) };
    };
    const [abandon, red] = await Promise.all([
      run(["tdd", "reset", TICKET, "--abandon", "--reason", REASON]),
      run(["tdd", "red", TICKET]),
    ]);
    const cycle = (await stored())?.cycles[0];
    if (cycle?.outcome === "abandoned") {
      // Abandonment won: RED either ran first and was refused as conflict, or saw no open cycle.
      expect(abandon.code).toBe(0);
      expect(red.code).not.toBe(0);
      expect(cycle.evidence.every((e) => e.classification !== "accepted")).toBe(true);
    } else {
      // RED won: the cycle is verified and abandonment was refused.
      expect(red.code).toBe(0);
      expect(abandon.code).not.toBe(0);
      expect(cycle?.phase).toBe("red-verified");
    }
  });
});
