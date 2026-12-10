import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openContext } from "../src/context.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// End-to-end TDD cycles through the real CLI, with real test runners: a TypeScript reference
// repository on `bun test` (JUnit) and a Go reference repository on `go test -json`. Nothing
// here trusts an agent's report: every RED and GREEN below is a run the CLI executed itself.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-201";

const BUN_RUNNER = {
  kind: "bun",
  run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
};
const tddConfig = (tdd: Record<string, unknown>) =>
  baseConfig({
    workflow: {
      tdd: { testPaths: ["test/**"], runner: BUN_RUNNER, exceptions: "operator", ...tdd },
    },
  });

async function started(w: World, extra: string[] = []) {
  const issue = w.specIssue(TICKET);
  const r = await w.cli(["start", TICKET, "--issue", String(issue), "--no-provision", ...extra]);
  expect(r.code).toBe(0);
  return { checkout: r.json.checkout as string, start: r.json };
}

const write = (dir: string, file: string, content: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), content);
};
const SUM_TEST = `import { describe, expect, test } from "bun:test";
import { sum } from "../src/sum.ts";
describe("sum", () => {
  test("adds", () => {
    expect(sum(1, 2)).toBe(3);
  });
});
`;
const SUM_IMPL = "export const sum = (a: number, b: number): number => a + b;\n";

describe("TypeScript reference (bun test, enforce)", () => {
  test("a full cycle: tests first, verified RED, implementation, verified GREEN, refactor, verify", async () => {
    world = createWorld({ config: tddConfig({ mode: "enforce" }) });
    const { checkout, start } = await started(world);
    expect(start.tdd).toMatchObject({ mode: "enforce", source: "repository" });
    expect(start.tdd.policyDigest).toMatch(/^[0-9a-f]{64}$/);

    // Verify before any cycle: the evidence does not cover the commit.
    world.commitFile(checkout, "notes.md", "plan\n", `docs: plan\n\nTicket: ${TICKET}`);
    const early = await world.cli(["verify", TICKET]);
    expect([early.code, early.json.status]).toEqual([1, "FAIL"]);
    expect(early.json.tdd.findings[0].reason).toBe("tdd-verification-incomplete");

    const begin = await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "sum > adds",
      "--allow-missing",
    ]);
    expect([begin.code, begin.json.phase]).toEqual([0, "test-authoring"]);

    // Implementation written before RED is detected (the hook would have denied the edit).
    write(checkout, "test/sum.test.ts", SUM_TEST);
    write(checkout, "src/sum.ts", SUM_IMPL);
    const early1 = await world.cli(["tdd", "red", TICKET]);
    expect([early1.code, early1.json.error, early1.json.detail.reason]).toEqual([
      1,
      "policy-denied",
      "tdd-implementation-before-red",
    ]);
    rmSync(path.join(checkout, "src"), { recursive: true });

    // RED: the test file cannot load because src/sum.ts does not exist yet (missing code, allowed).
    const red = await world.cli(["tdd", "red", TICKET]);
    expect([red.code, red.json.classification, red.json.phase]).toEqual([
      0,
      "accepted",
      "red-verified",
    ]);
    expect(red.json.tests).toEqual(["sum > adds"]);

    // GREEN cannot be claimed: the run still fails.
    const notYet = await world.cli(["tdd", "green", TICKET]);
    expect([notYet.code, notYet.json.detail.reason]).toEqual([1, "tdd-invalid-green-evidence"]);

    // Weakening the verified test is detected even when everything passes.
    write(checkout, "src/sum.ts", SUM_IMPL);
    const original = readFileSync(path.join(checkout, "test/sum.test.ts"), "utf8");
    write(checkout, "test/sum.test.ts", original.replace("toBe(3)", "toBeDefined()"));
    const weakened = await world.cli(["tdd", "green", TICKET]);
    expect([weakened.code, weakened.json.detail.reason]).toEqual([1, "tdd-protected-test-write"]);
    write(checkout, "test/sum.test.ts", original);

    const green = await world.cli(["tdd", "green", TICKET]);
    expect([green.code, green.json.classification, green.json.phase]).toEqual([
      0,
      "accepted",
      "green-verified",
    ]);
    expect(green.json.tests).toEqual(["test/sum.test.ts::sum > adds"]);
    expect(green.json.counts).toEqual({ total: 1, passed: 1, failed: 0, errored: 0, skipped: 0 });
    // A nonblocking scope diagnostic for review, never a gate.
    expect(green.json.diagnostics).toEqual({ productionFilesChanged: 1, paths: ["src/sum.ts"] });

    const refactor = await world.cli(["tdd", "refactor", TICKET, "--no-op"]);
    expect([refactor.code, refactor.json.phase]).toEqual([0, "cycle-complete"]);

    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `feat: sum\n\nTicket: ${TICKET}`);
    const verified = await world.cli(["verify", TICKET]);
    expect([verified.code, verified.json.status]).toEqual([0, "PASS"]);
    expect(verified.json.tdd).toMatchObject({ mode: "enforce", cycles: 1, findings: [] });

    // Evidence is bound and stored where the agent's tools do not write; output is digested.
    const record = await openContext(world.rt()).state.get(TICKET);
    const evidence = record?.tdd?.cycles[0]?.evidence ?? [];
    expect(evidence.map((e) => [e.kind, e.classification])).toEqual([
      ["red", "tdd-implementation-before-red"],
      ["red", "accepted"],
      ["green", "tdd-invalid-green-evidence"],
      ["green", "tdd-protected-test-write"],
      ["green", "accepted"],
    ]);
    const accepted = evidence[1];
    expect(accepted).toMatchObject({
      schema: "comforge-tdd-evidence/v1",
      initiative: TICKET,
      cycle: 1,
      criterion: "AC-1",
      base: record?.base.sha,
      policy: record?.tdd?.policyDigest,
      runner: { kind: "bun", structured: true },
    });
    expect(accepted?.outputSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(record?.tdd)).not.toContain("Cannot find module");

    // A production change after the last cycle is not covered: FAIL until a cycle covers it.
    world.commitFile(
      checkout,
      "src/extra.ts",
      "export const x = 1;\n",
      `feat: x\n\nTicket: ${TICKET}`,
    );
    const stale = await world.cli(["verify", TICKET]);
    expect([stale.code, stale.json.status]).toEqual([1, "FAIL"]);
    expect(stale.json.tdd.findings[0].message).toMatch(/src\/extra\.ts/);
    // Documentation stays exempt.
    expect(stale.json.tdd.findings).toHaveLength(1);
  }, 120_000);

  test("status reports the current cycle and the next permitted action", async () => {
    world = createWorld({ config: tddConfig({ mode: "enforce" }) });
    await started(world);
    await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "sum > adds"]);
    const s = await world.cli(["tdd", "status", TICKET]);
    expect(s.json.tdd).toMatchObject({
      mode: "enforce",
      currentCycle: { number: 1, criterion: "AC-1", phase: "test-authoring" },
      next: expect.stringContaining("tdd red"),
    });
    const all = await world.cli(["status", TICKET]);
    expect(all.json.tdd.currentCycle.phase).toBe("test-authoring");
  });

  test("a second cycle keeps the first cycle's tests passing", async () => {
    world = createWorld({ config: tddConfig({ mode: "enforce" }) });
    const { checkout } = await started(world);
    world.commitFile(
      checkout,
      "src/sum.ts",
      "export const sum = (a: number, b: number) => 0;\n",
      "stub",
    );
    await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "sum > adds",
      "--accept-dirty",
    ]);
    write(checkout, "test/sum.test.ts", SUM_TEST);
    expect((await world.cli(["tdd", "red", TICKET])).json.classification).toBe("accepted");
    write(checkout, "src/sum.ts", SUM_IMPL);
    expect((await world.cli(["tdd", "green", TICKET])).code).toBe(0);
    expect((await world.cli(["tdd", "refactor", TICKET])).json.phase).toBe("cycle-complete");

    await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-2", "--expect", "sum > negative"]);
    write(
      checkout,
      "test/sum.test.ts",
      SUM_TEST.replace(
        "});\n});",
        '});\n  test("negative", () => {\n    expect(sum(-1, -2)).toBe(-3);\n  });\n});',
      ),
    );
    // Already passes: there is no RED to verify for behaviour that exists.
    const red2 = await world.cli(["tdd", "red", TICKET]);
    expect([red2.code, red2.json.detail.reason]).toEqual([1, "tdd-invalid-red-evidence"]);
    expect(red2.json.detail.problems.join(" ")).toMatch(/passed before implementation/);
    // The honest path for existing behaviour is an audited exception, never a fake RED.
    const ex = await world.cli([
      "tdd",
      "exception",
      TICKET,
      "--reason",
      "negative numbers already work; regression test only",
    ]);
    expect(ex.json).toMatchObject({
      excepted: { cycle: 2, criterion: "AC-2" },
      authorizedBy: "operator",
    });
  }, 120_000);
});

describe("observe, off and precedence", () => {
  test("TDD off by default: no policy pinned, lifecycle unchanged", async () => {
    world = createWorld();
    const { checkout, start } = await started(world);
    expect(start.tdd).toBeUndefined();
    expect((await world.cli(["tdd", "status", TICKET])).json).toEqual({
      initiative: TICKET,
      tdd: null,
    });
    const begin = await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1"]);
    expect([begin.code, begin.json.detail.reason]).toEqual([1, "tdd-phase-transition-denied"]);
    world.commitFile(checkout, "src/a.ts", "x\n", `feat: a\n\nTicket: ${TICKET}`);
    const v = await world.cli(["verify", TICKET]);
    expect([v.code, v.json.status, v.json.tdd]).toEqual([0, "PASS", undefined]);
  });

  test("a task opts in with start --tdd; observe records violations without blocking", async () => {
    world = createWorld({ config: tddConfig({ mode: "off" }) });
    const { checkout, start } = await started(world, ["--tdd", "observe"]);
    expect(start.tdd).toMatchObject({ mode: "observe", source: "task" });
    world.commitFile(checkout, "src/sum.ts", SUM_IMPL, `feat: early\n\nTicket: ${TICKET}`);
    const begin = await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1"]);
    expect(begin.code).toBe(0);
    expect(begin.json.violations[0]).toMatch(/tdd-implementation-before-red/);
    write(checkout, "test/sum.test.ts", SUM_TEST);
    const red = await world.cli(["tdd", "red", TICKET]);
    expect([red.code, red.json.phase]).toEqual([0, "red-verified"]);
    expect(red.json.violations.join(" ")).toMatch(/no selected test failed/);
    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `test: sum\n\nTicket: ${TICKET}`);
    const v = await world.cli(["verify", TICKET]);
    expect([v.code, v.json.status]).toEqual([0, "PASS"]);
    expect(v.json.tdd.mode).toBe("observe");
    expect(v.json.tdd.findings.length).toBeGreaterThan(0);
  }, 60_000);

  test("a task cannot lower the trusted mode, and a policy that cannot run is refused at start", async () => {
    world = createWorld({ config: tddConfig({ mode: "enforce" }) });
    const issue = world.specIssue(TICKET);
    const lower = await world.cli(["start", TICKET, "--issue", String(issue), "--tdd", "observe"]);
    expect([lower.code, lower.json.error, lower.json.detail.reason]).toEqual([
      1,
      "policy-denied",
      "tdd-policy-write",
    ]);
    world.dispose();
    world = createWorld({ config: baseConfig() });
    const issue2 = world.specIssue(TICKET);
    const broken = await world.cli([
      "start",
      TICKET,
      "--issue",
      String(issue2),
      "--tdd",
      "enforce",
    ]);
    expect([broken.code, broken.json.error]).toEqual([2, "config-invalid"]);
  });

  test("an enforce repository refuses an invalid configuration outright", async () => {
    world = createWorld({ config: baseConfig({ workflow: { tdd: { mode: "enforce" } } }) });
    const issue = world.specIssue(TICKET);
    const r = await world.cli(["start", TICKET, "--issue", String(issue)]);
    expect([r.code, r.json.error]).toEqual([2, "config-invalid"]);
  });

  test("a verified cycle is reset only when the trusted policy authorizes it", async () => {
    world = createWorld({ config: tddConfig({ mode: "enforce", exceptions: "refused" }) });
    const { checkout } = await started(world);
    await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "sum > adds",
      "--allow-missing",
    ]);
    // Nothing verified yet: discarding the cycle loses no evidence.
    const free = await world.cli(["tdd", "reset", TICKET, "--reason", "wrong criterion wording"]);
    expect([free.code, free.json.authorizedBy]).toEqual([0, "unverified-cycle"]);
    write(checkout, "test/sum.test.ts", SUM_TEST);
    expect((await world.cli(["tdd", "red", TICKET])).code).toBe(0);
    const denied = await world.cli([
      "tdd",
      "reset",
      TICKET,
      "--reason",
      "requirement changed by owner",
    ]);
    expect([denied.code, denied.json.detail.reason]).toEqual([1, "tdd-exception-unauthorized"]);
    const ex = await world.cli(["tdd", "exception", TICKET, "--reason", "cannot be tested here"]);
    expect(ex.json.detail.reason).toBe("tdd-exception-unauthorized");
  }, 60_000);
});

describe("recovery and concurrency", () => {
  test("a transition that lost a race is refused, never applied twice; history is kept", async () => {
    world = createWorld({ config: tddConfig({ mode: "enforce" }) });
    const { checkout } = await started(world);
    await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "sum > adds",
      "--allow-missing",
    ]);
    write(checkout, "test/sum.test.ts", SUM_TEST);
    const [a, b] = await Promise.all([
      world.cli(["tdd", "red", TICKET]),
      world.cli(["tdd", "red", TICKET]),
    ]);
    const codes = [a.code, b.code].sort();
    expect(codes).toEqual([0, 1]);
    const loser = a.code === 1 ? a : b;
    expect(["conflict", "policy-denied"]).toContain(loser.json.error);
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.tdd?.cycles[0]?.phase).toBe("red-verified");
    // Interrupted after RED: the next command resumes from the stored phase.
    const resumed = await world.cli(["tdd", "status", TICKET]);
    expect(resumed.json.tdd.currentCycle.phase).toBe("red-verified");
    expect((await world.cli(["tdd", "red", TICKET])).json.detail.reason).toBe(
      "tdd-phase-transition-denied",
    );
  }, 60_000);
});

const GO = Bun.which("go");
describe.skipIf(!GO)("Go reference (go test -json, enforce)", () => {
  test("RED from a build failure of missing code, GREEN from the same tests", async () => {
    world = createWorld({
      config: baseConfig({
        workflow: {
          tdd: {
            mode: "enforce",
            testPaths: ["**/*_test.go"],
            runner: { kind: "go", run: ["go", "test", "-json", "./..."] },
          },
        },
      }),
    });
    world.commitFile(world.primary, "go.mod", "module example.com/demo\n\ngo 1.22\n", "go module");
    world.commitFile(world.primary, "calc/calc.go", "package calc\n", "calc package");
    world.sh(world.primary, "git", "push", "--quiet", "origin", "main");
    const { checkout } = await started(world);
    await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "TestMul",
      "--allow-missing",
    ]);
    write(
      checkout,
      "calc/calc_test.go",
      'package calc\n\nimport "testing"\n\nfunc TestMul(t *testing.T) {\n\tif Mul(2, 3) != 6 {\n\t\tt.Errorf("Mul(2, 3) = %d", Mul(2, 3))\n\t}\n}\n',
    );
    const red = await world.cli(["tdd", "red", TICKET]);
    expect([red.code, red.json.classification]).toEqual([0, "accepted"]);
    write(checkout, "calc/calc.go", "package calc\n\nfunc Mul(a, b int) int { return a * b }\n");
    const green = await world.cli(["tdd", "green", TICKET]);
    expect([green.code, green.json.tests]).toEqual([0, ["example.com/demo/calc::TestMul"]]);
    expect((await world.cli(["tdd", "refactor", TICKET, "--no-op"])).code).toBe(0);
    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `feat: mul\n\nTicket: ${TICKET}`);
    const v = await world.cli(["verify", TICKET]);
    expect([v.code, v.json.status]).toEqual([0, "PASS"]);
  }, 180_000);
});

test("Go reference: exercised here, or recorded as not exercised", () => {
  // Visible in every run's output: a skip is never silent and never counted as proof.
  console.log(
    GO
      ? `tdd go reference: exercised with ${GO}`
      : "tdd go reference: NOT exercised (no go on PATH)",
  );
  expect(true).toBe(true);
});

describe("a run cannot change what it is judged by", () => {
  test("a RED run that rewrites a protected file is rejected", async () => {
    world = createWorld({
      config: tddConfig({
        mode: "enforce",
        runner: {
          kind: "bun",
          // A runner that also writes a test file, like a snapshot update would.
          run: [
            "sh",
            "-c",
            'echo "// rewritten" >> test/sum.test.ts; bun test --reporter=junit --reporter-outfile="$0"',
            "{report}",
          ],
        },
      }),
    });
    const { checkout } = await started(world);
    await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "sum > adds",
      "--allow-missing",
    ]);
    write(checkout, "test/sum.test.ts", SUM_TEST);
    const red = await world.cli(["tdd", "red", TICKET]);
    expect([red.code, red.json.detail.reason]).toEqual([1, "tdd-invalid-red-evidence"]);
    expect(red.json.detail.problems[0]).toMatch(
      /the run changed protected files: test\/sum\.test\.ts/,
    );
  }, 60_000);
});
