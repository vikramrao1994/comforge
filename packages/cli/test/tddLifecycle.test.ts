import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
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
      tdd: { testPaths: ["test/**"], runner: BUN_RUNNER, ...tdd },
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
    // The stub is on the base branch: it is not this initiative's implementation.
    world.commitFile(
      world.primary,
      "src/sum.ts",
      "export const sum = (a: number, b: number) => 0;\n",
      "stub",
    );
    world.sh(world.primary, "git", "push", "--quiet", "origin", "main");
    const { checkout } = await started(world);
    await world.cli(["tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "sum > adds"]);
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
    // An exception is the honest path, but it needs authority this operator-mode repository
    // cannot establish: the agent running the command cannot approve itself.
    const ex = await world.cli([
      "tdd",
      "exception",
      TICKET,
      "--reason",
      "negative numbers already work",
    ]);
    expect([ex.code, ex.json.error, ex.json.detail.reason]).toEqual([
      1,
      "authorization-required",
      "tdd-exception-unauthorized",
    ]);
    expect(ex.json.message).toMatch(/"operator"/);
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

// M1 and M2 of the PR #128 review: discarding verified evidence, excusing a criterion and
// accepting implementation written first each need authority established outside the agent: an
// owner-signed grant scoped to tdd-exception and to that exact request.
describe("excusals need an owner grant for the exact request", () => {
  const owner = (() => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    return {
      publicKeyPem,
      privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      keyId: keyIdFor(publicKeyPem),
    };
  })();
  const ownerGrantConfig = () =>
    baseConfig({
      workflow: { tdd: { mode: "enforce", testPaths: ["test/**"], runner: BUN_RUNNER } },
      security: {
        credentials: { source: "env", variable: "ACME_TOKEN" },
        authorization: {
          mode: "owner-grant",
          grantScheme: "acme-grant/v1",
          trustedKeys: [{ keyId: owner.keyId, publicKeyPem: owner.publicKeyPem, label: "owner" }],
        },
      },
    });
  /** The owner signs a refusal's grant template, out of the agent's process. */
  async function sign(template: unknown, key = owner.privateKeyPem) {
    const grantFile = path.join(world.root, `grant-${Math.random().toString(36).slice(2)}.json`);
    const keyFile = path.join(world.root, "owner.pem");
    writeFileSync(grantFile, JSON.stringify(template));
    writeFileSync(keyFile, key);
    const envelope = (
      await world.cli(["grant", "sign", TICKET, "--grant", grantFile, "--key", keyFile])
    ).json;
    const out = path.join(world.root, `envelope-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(out, JSON.stringify(envelope));
    return out;
  }

  test("M1: a verified reset is refused without the grant, with another request's grant or a foreign key", async () => {
    world = createWorld({ config: ownerGrantConfig() });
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
    // Nothing verified: no authority needed, and the provenance says so.
    const free = await world.cli(["tdd", "reset", TICKET, "--reason", "wrong criterion wording"]);
    expect([free.code, free.json.authority]).toEqual([0, { mode: "unverified-cycle" }]);
    write(checkout, "test/sum.test.ts", SUM_TEST);
    expect((await world.cli(["tdd", "red", TICKET])).code).toBe(0);

    const reason = "the owner changed the requirement";
    const denied = await world.cli(["tdd", "reset", TICKET, "--reason", reason]);
    expect([denied.code, denied.json.error, denied.json.detail.reason]).toEqual([
      1,
      "authorization-required",
      "tdd-exception-unauthorized",
    ]);
    const template = denied.json.detail.grantTemplate;
    expect(template.scope.commands).toEqual([
      { command: "tdd-exception", action: "reset", request: denied.json.detail.requestDigest },
    ]);
    // A grant for another request (another reason) does not authorize this one.
    const other = (
      await world.cli(["tdd", "reset", TICKET, "--reason", "a different reason entirely"])
    ).json.detail.grantTemplate;
    const wrong = await world.cli([
      "tdd",
      "reset",
      TICKET,
      "--reason",
      reason,
      "--grant",
      await sign(other),
    ]);
    expect([wrong.code, wrong.json.error]).toEqual([1, "unauthorized"]);
    const stranger = generateKeyPairSync("ed25519")
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    const foreign = await world.cli([
      "tdd",
      "reset",
      TICKET,
      "--reason",
      reason,
      "--grant",
      await sign(template, stranger),
    ]);
    expect([foreign.code, foreign.json.error]).toEqual([1, "unauthorized"]);

    const granted = await world.cli([
      "tdd",
      "reset",
      TICKET,
      "--reason",
      reason,
      "--grant",
      await sign(template),
    ]);
    expect(granted.code).toBe(0);
    expect(granted.json.authority).toMatchObject({
      mode: "owner-grant",
      grantId: template.grantId,
      keyId: owner.keyId,
    });
    const status = (await world.cli(["tdd", "status", TICKET])).json.tdd;
    expect(
      status.excused.map((e: { action: string; authority: { mode: string } }) => [
        e.action,
        e.authority.mode,
      ]),
    ).toEqual([
      ["reset", "unverified-cycle"],
      ["reset", "owner-grant"],
    ]);
    // The grant was spent: the same envelope cannot authorize anything again.
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.grantUses?.map((u) => u.command)).toEqual(["tdd-exception"]);
  }, 120_000);

  test("M2: implementation written first is never presented as test-first", async () => {
    world = createWorld({ config: ownerGrantConfig() });
    const { checkout } = await started(world);
    world.commitFile(checkout, "src/sum.ts", SUM_IMPL, `feat: sum first\n\nTicket: ${TICKET}`);
    const refused = await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "sum > adds",
    ]);
    expect([refused.code, refused.json.detail.reason, refused.json.detail.paths]).toEqual([
      1,
      "tdd-implementation-before-red",
      ["src/sum.ts"],
    ]);
    const args = [
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "sum > adds",
      "--accept-dirty",
      "--reason",
      "written before TDD was enabled",
    ];
    const noGrant = await world.cli(args);
    expect([noGrant.code, noGrant.json.error]).toEqual([1, "authorization-required"]);
    expect(Object.keys(noGrant.json.detail.request.paths)).toEqual(["src/sum.ts"]);
    const begun = await world.cli([
      ...args,
      "--grant",
      await sign(noGrant.json.detail.grantTemplate),
    ]);
    expect([begun.code, begun.json.baseline.accepted, begun.json.baseline.authority.mode]).toEqual([
      0,
      ["src/sum.ts"],
      "owner-grant",
    ]);
    // The accepted implementation already passes, so it cannot become RED.
    write(checkout, "test/sum.test.ts", SUM_TEST);
    const red = await world.cli(["tdd", "red", TICKET]);
    expect(red.json.detail.problems.join(" ")).toMatch(/passed before implementation/);
    // Excusing the criterion needs its own grant, for the files as they are now.
    const exArgs = [
      "tdd",
      "exception",
      TICKET,
      "--reason",
      "implemented before the policy applied",
    ];
    const ex = await world.cli([
      ...exArgs,
      "--grant",
      await sign((await world.cli(exArgs)).json.detail.grantTemplate),
    ]);
    expect(ex.code).toBe(0);
    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `test: sum\n\nTicket: ${TICKET}`);
    const v = await world.cli(["verify", TICKET]);
    // Delivered, but as excused work: no verified cycle is claimed.
    expect([v.code, v.json.status, v.json.tdd.cycles, v.json.tdd.findings]).toEqual([
      0,
      "PASS",
      0,
      [],
    ]);
    expect(
      v.json.tdd.excused.map((e: { action: string; paths: string[] }) => [e.action, e.paths]),
    ).toEqual([
      ["accept-dirty", ["src/sum.ts"]],
      ["exception", []],
    ]);
    // A later change to excused production is not excused.
    world.commitFile(
      checkout,
      "src/sum.ts",
      "export const sum = () => 0;\n",
      `fix: x\n\nTicket: ${TICKET}`,
    );
    const stale = await world.cli(["verify", TICKET]);
    expect([stale.code, stale.json.tdd.findings[0].message]).toEqual([
      1,
      expect.stringContaining("src/sum.ts"),
    ]);
  }, 120_000);

  test("M2: a reset cannot relabel implementation written during test authoring", async () => {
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
    write(checkout, "src/sum.ts", SUM_IMPL);
    write(checkout, "test/sum.test.ts", SUM_TEST);
    expect(
      (await world.cli(["tdd", "reset", TICKET, "--reason", "start the criterion over"])).code,
    ).toBe(0);
    const red = await world.cli(["tdd", "red", TICKET]);
    expect([red.code, red.json.detail.reason]).toEqual([1, "tdd-implementation-before-red"]);
  }, 60_000);

  test("operator mode cannot establish the authority: every excusal is refused", async () => {
    world = createWorld({ config: tddConfig({ mode: "enforce" }) });
    const { checkout } = await started(world);
    world.commitFile(checkout, "src/sum.ts", SUM_IMPL, `feat: sum first\n\nTicket: ${TICKET}`);
    const begin = await world.cli([
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-1",
      "--expect",
      "sum > adds",
      "--accept-dirty",
      "--reason",
      "I approve this myself",
    ]);
    expect([begin.code, begin.json.error, begin.json.detail.grantTemplate]).toEqual([
      1,
      "authorization-required",
      undefined,
    ]);
    const ex = await world.cli([
      "tdd",
      "exception",
      TICKET,
      "--reason",
      "nothing here can be tested",
    ]);
    expect([ex.code, ex.json.error]).toEqual([1, "authorization-required"]);
  }, 60_000);
});
