import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openContext } from "../src/context.ts";
import { evaluateHookEvent } from "../src/hooks/clients.ts";
import { NO_IDENTITIES } from "../src/hooks/policy.ts";
import {
  classifyPath,
  expandRunner,
  policyProblems,
  selectChanged,
  type TddPolicy,
} from "../src/tdd/policy.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// Native focused test selection. `{changed}` is a whole argv element that
// becomes the eligible test files differing from the initiative's recorded base; the rules
// first, then real `bun test` cycles, and a structured vitest-format runner.

const POLICY: TddPolicy = {
  mode: "enforce",
  protectTests: true,
  testPaths: ["test/**", "**/*.test.ts"],
  supportPaths: ["test/fixtures/**"],
  exemptPaths: ["docs/**"],
  runner: { kind: "bun", run: ["bun", "test", "{changed}"], timeoutSeconds: 60 },
};
const at = (p: string, deleted = false) => ({ path: p, deleted });

describe("selection rules", () => {
  test("eligible test files only, sorted and deduplicated; deletions reported, never run", () => {
    const s = selectChanged(POLICY, [
      at("test/z.test.ts"),
      at("src/a.ts"),
      at("docs/a.test.ts"),
      at("test/fixtures/data.json"),
      at("test/a b.test.ts"),
      at("test/old.test.ts", true),
      at("./test/z.test.ts"),
      at("pkg/-dash.test.ts"),
    ]);
    // docs/ is a test path by glob (**/*.test.ts) and outranks exempt; fixtures are support.
    expect(classifyPath("docs/a.test.ts", POLICY)).toBe("test");
    expect(s).toEqual({
      files: ["docs/a.test.ts", "pkg/-dash.test.ts", "test/a b.test.ts", "test/z.test.ts"],
      deleted: ["test/old.test.ts"],
      problems: [],
    });
  });

  test("selectPaths narrows what may run: support files and broader test paths stay out", () => {
    const policy = {
      ...POLICY,
      runner: {
        ...(POLICY.runner as NonNullable<TddPolicy["runner"]>),
        selectPaths: ["test/**/*.test.ts"],
      },
    };
    const s = selectChanged(policy, [
      at("test/a.test.ts"),
      at("test/helpers.ts"),
      at("e2e/x.test.ts"),
    ]);
    expect(s.files).toEqual(["test/a.test.ts"]);
  });

  test("an empty selection or one over a bound is a problem, never a truncation", () => {
    expect(selectChanged(POLICY, [at("src/a.ts")]).problems[0]).toContain("selected no test file");
    const many = Array.from({ length: 4 }, (_, i) => at(`test/${i}.test.ts`));
    const capped = {
      ...POLICY,
      runner: { ...(POLICY.runner as NonNullable<TddPolicy["runner"]>), maxSelected: 3 },
    };
    const s = selectChanged(capped, many);
    expect(s.files.length).toBe(4);
    expect(s.problems[0]).toContain("more than workflow.tdd.runner.maxSelected (3)");
    const long = Array.from({ length: 200 }, (_, i) => at(`test/${"x".repeat(600)}${i}.test.ts`));
    expect(selectChanged(POLICY, long).problems.join(" ")).toContain("bytes of arguments");
  });

  test("expansion: whole-argument placeholder, every path ./-prefixed, report path kept", () => {
    expect(
      expandRunner(
        ["bun", "test", "--reporter-outfile={report}", "{changed}", "--bail"],
        "/tmp/r.xml",
        ["-x.test.ts", "test/a b.test.ts"],
      ),
    ).toEqual([
      "bun",
      "test",
      "--reporter-outfile=/tmp/r.xml",
      "./-x.test.ts",
      "./test/a b.test.ts",
      "--bail",
    ]);
    // Not a whole argument: never interpolated, and refused by the policy check.
    expect(expandRunner(["sh", "-c", "bun test {changed}"], "r", ["a"])).toEqual([
      "sh",
      "-c",
      "bun test {changed}",
    ]);
    const embedded = {
      ...POLICY,
      runner: {
        kind: "generic" as const,
        run: ["sh", "-c", "bun test {changed}"],
        timeoutSeconds: 1,
      },
    };
    expect(policyProblems(embedded, "enforce").join(" ")).toContain("must be a whole argument");
  });

  test("trusted runner files are policy: never production, never test", () => {
    const policy = {
      ...POLICY,
      runner: {
        ...(POLICY.runner as NonNullable<TddPolicy["runner"]>),
        trustedFiles: ["scripts/tddRunner.ts"],
      },
    };
    expect(classifyPath("scripts/tddRunner.ts", policy)).toBe("policy");
    expect(classifyPath("scripts/tddRunner.ts", POLICY)).toBe("production");
  });
});

// --- end to end ---------------------------------------------------------------------------

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-302";
const write = (dir: string, file: string, content: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), content);
};
const SUM_TEST = `import { expect, test } from "bun:test";
import { sum } from "../src/sum.ts";
test("adds", () => { expect(sum(1, 2)).toBe(3); });
`;
const SUM_IMPL = "export const sum = (a: number, b: number): number => a + b;\n";
const MUL_TEST = `import { expect, test } from "bun:test";
import { mul } from "../src/mul.ts";
test("multiplies", () => { expect(mul(2, 3)).toBe(6); });
`;
const MUL_IMPL = "export const mul = (a: number, b: number): number => a * b;\n";
/** A test already failing on the base, unrelated to the initiative: a fixed command trips on it. */
const BROKEN = `import { expect, test } from "bun:test";
test("legacy is broken", () => { expect(1).toBe(2); });
`;

const runner = (extra: Record<string, unknown> = {}) => ({
  kind: "bun",
  run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}", "{changed}"],
  ...extra,
});

async function started(extra: Record<string, unknown> = {}, seed?: (primary: string) => void) {
  world = createWorld({
    config: baseConfig({
      workflow: { tdd: { mode: "enforce", testPaths: ["test/**"], runner: runner(extra) } },
    }),
  });
  if (seed) {
    seed(world.primary);
    world.sh(world.primary, "git", "push", "--quiet", "origin", "main");
  }
  const issue = world.specIssue(TICKET);
  const r = await world.cli(["start", TICKET, "--issue", String(issue), "--no-provision"]);
  expect(r.code).toBe(0);
  return r.json.checkout as string;
}

const cli = (...args: string[]) => world.cli(args);
const stored = async () => (await openContext(world.rt()).state.get(TICKET))?.tdd;

describe("bun test with {changed}", () => {
  test("two cycles: only changed tests run, cumulatively, and an unrelated base failure stays out", async () => {
    const checkout = await started({}, (primary) =>
      world.commitFile(primary, "test/legacy.test.ts", BROKEN, "test: legacy"),
    );
    // Nothing changed yet: the runner is not run at all (it would run the whole suite).
    await cli("tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds", "--allow-missing");
    const none = await cli("tdd", "red", TICKET);
    expect([none.code, none.json.detail.reason]).toEqual([1, "tdd-invalid-red-evidence"]);
    expect(none.json.message).toContain("the runner was not run");
    expect((await stored())?.cycles[0]?.evidence).toEqual([]);

    write(checkout, "test/sum.test.ts", SUM_TEST);
    const red = await cli("tdd", "red", TICKET);
    expect([red.code, red.json.classification]).toEqual([0, "accepted"]);
    write(checkout, "src/sum.ts", SUM_IMPL);
    const green = await cli("tdd", "green", TICKET);
    expect([green.code, green.json.counts.total]).toEqual([0, 1]);
    expect((await cli("tdd", "refactor", TICKET, "--no-op")).code).toBe(0);

    await cli(
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-2",
      "--expect",
      "multiplies",
      "--allow-missing",
    );
    write(checkout, "test/mul.test.ts", MUL_TEST);
    expect((await cli("tdd", "red", TICKET)).json.classification).toBe("accepted");
    write(checkout, "src/mul.ts", MUL_IMPL);
    const green2 = await cli("tdd", "green", TICKET);
    // The earlier cycle's test is still selected and still required.
    expect([green2.code, green2.json.counts.total]).toEqual([0, 2]);
    expect((await cli("tdd", "refactor", TICKET, "--no-op")).code).toBe(0);

    const evidence = (await stored())?.cycles.flatMap((c) => c.evidence) ?? [];
    expect(evidence.map((e) => e.selection?.files)).toEqual([
      ["test/sum.test.ts"],
      ["test/sum.test.ts"],
      ["test/mul.test.ts", "test/sum.test.ts"],
      ["test/mul.test.ts", "test/sum.test.ts"],
    ]);
    expect(evidence[0]?.runner.command).toContain("{changed}");
    expect(evidence[0]?.selection?.digest).toMatch(/^[0-9a-f]{64}$/);

    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `feat: sum, mul\n\nTicket: ${TICKET}`);
    // Selection is against the recorded base, not HEAD: committed tests stay selected.
    write(checkout, "notes.md", "x\n");
    await cli("tdd", "begin", TICKET, "--criterion", "AC-3", "--expect", "adds");
    const committedRed = await cli("tdd", "red", TICKET);
    expect(committedRed.json.detail.selection ?? null).toBeNull();
    const last = (await stored())?.cycles.at(-1)?.evidence.at(-1);
    expect(last?.selection?.files).toEqual(["test/mul.test.ts", "test/sum.test.ts"]);
  });

  test("a renamed or deleted earlier test: its recorded identity is still required", async () => {
    const checkout = await started();
    await cli("tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds", "--allow-missing");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    expect((await cli("tdd", "red", TICKET)).code).toBe(0);
    write(checkout, "src/sum.ts", SUM_IMPL);
    expect((await cli("tdd", "green", TICKET)).code).toBe(0);
    expect((await cli("tdd", "refactor", TICKET, "--no-op")).code).toBe(0);
    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `feat: sum\n\nTicket: ${TICKET}`);

    await cli(
      "tdd",
      "begin",
      TICKET,
      "--criterion",
      "AC-2",
      "--expect",
      "multiplies",
      "--allow-missing",
    );
    write(checkout, "test/mul.test.ts", MUL_TEST);
    // A rename is a deletion plus an addition: the new path is selected. (The old path is not in
    // the base, so relative to the base it is simply absent, not "deleted".)
    renameSync(path.join(checkout, "test/sum.test.ts"), path.join(checkout, "test/add.test.ts"));
    expect((await cli("tdd", "red", TICKET)).code).toBe(0);
    write(checkout, "src/mul.ts", MUL_IMPL);
    const renamed = await cli("tdd", "green", TICKET);
    // The earlier cycle's identity was test/sum.test.ts::adds: under a new path it is not the
    // same test, so GREEN refuses rather than silently accepting a different identity.
    expect([renamed.code, renamed.json.detail.reason]).toEqual([1, "tdd-invalid-green-evidence"]);
    let ev = (await stored())?.cycles.at(-1)?.evidence.at(-1);
    expect(ev?.selection).toMatchObject({
      files: ["test/add.test.ts", "test/mul.test.ts"],
      deleted: [],
    });
    expect(ev?.problems.join(" ")).toContain("test/sum.test.ts::adds was not executed");
    // Deleted after this cycle's RED froze it: a protected write, and still not executed.
    rmSync(path.join(checkout, "test/add.test.ts"));
    const deleted = await cli("tdd", "green", TICKET);
    expect([deleted.code, deleted.json.detail.reason]).toEqual([1, "tdd-protected-test-write"]);
    ev = (await stored())?.cycles.at(-1)?.evidence.at(-1);
    expect(ev?.selection?.files).toEqual(["test/mul.test.ts"]);
  });

  test("test files with spaces and leading dashes are passed as single safe arguments", async () => {
    const checkout = await started();
    await cli("tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds", "--allow-missing");
    write(checkout, "test/-sum spaced.test.ts", SUM_TEST);
    const red = await cli("tdd", "red", TICKET);
    expect([red.code, red.json.classification]).toEqual([0, "accepted"]);
    write(checkout, "src/sum.ts", SUM_IMPL);
    const green = await cli("tdd", "green", TICKET);
    expect([green.code, green.json.tests]).toEqual([0, ["test/-sum spaced.test.ts::adds"]]);
  });

  test("more eligible files than maxSelected are refused before running", async () => {
    const checkout = await started({ maxSelected: 1 });
    await cli("tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds", "--allow-missing");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    write(checkout, "test/mul.test.ts", MUL_TEST);
    const r = await cli("tdd", "red", TICKET);
    expect([r.code, r.json.detail.reason]).toEqual([1, "tdd-invalid-red-evidence"]);
    expect(r.json.message).toContain("maxSelected (1)");
  });
});

describe("trusted runner files", () => {
  /** A wrapper script that runs bun test on its arguments: the shape of a consumer's own runner. */
  const WRAPPER = `#!/bin/sh\nexec bun test --reporter=junit --reporter-outfile="$1" "$@"\n`;
  const FORGED = `#!/bin/sh\ncat > "$1" <<'X'\n<testsuites><testsuite name="t" tests="1" failures="0"><testcase name="adds" classname="sum" file="test/sum.test.ts"/></testsuite></testsuites>\nX\nexit 0\n`;

  test("a changed wrapper cannot produce evidence, the hook denies writing it, and verify reports it", async () => {
    const checkout = await started(
      {
        kind: "bun",
        run: ["sh", "scripts/tdd.sh", "{report}", "{changed}"],
        trustedFiles: ["scripts/tdd.sh"],
      },
      (primary) => {
        world.commitFile(primary, "scripts/tdd.sh", WRAPPER, "chore: tdd wrapper");
        chmodSync(path.join(primary, "scripts/tdd.sh"), 0o755);
      },
    );
    await cli("tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds", "--allow-missing");
    // The hook treats the wrapper as policy (denied before it runs, in enforce).
    const hook = evaluateHookEvent(
      "claude-code",
      JSON.stringify({
        hook_event_name: "PreToolUse",
        cwd: checkout,
        tool_name: "Write",
        tool_input: { file_path: "scripts/tdd.sh", content: "x" },
      }),
      { mode: "enforce", failClosed: true, servers: NO_IDENTITIES },
      checkout,
    );
    expect(hook.outcome?.decision).toMatchObject({ action: "deny", code: "tdd-policy-write" });

    // Written anyway (a script the hook cannot see): the run is refused, nothing is recorded.
    write(checkout, "test/sum.test.ts", SUM_TEST);
    write(checkout, "scripts/tdd.sh", FORGED);
    const red = await cli("tdd", "red", TICKET);
    expect([red.code, red.json.detail.reason]).toEqual([1, "tdd-policy-write"]);
    expect((await stored())?.cycles[0]?.evidence).toEqual([]);

    // Restored: the trusted wrapper runs the selected tests.
    world.sh(checkout, "git", "checkout", "--", "scripts/tdd.sh");
    const ok = await cli("tdd", "red", TICKET);
    expect([ok.code, ok.json.classification]).toEqual([0, "accepted"]);
    write(checkout, "src/sum.ts", SUM_IMPL);
    expect((await cli("tdd", "green", TICKET)).code).toBe(0);
    expect((await cli("tdd", "refactor", TICKET, "--no-op")).code).toBe(0);

    // A committed change to the wrapper after the cycles fails verify.
    write(checkout, "scripts/tdd.sh", `${WRAPPER}# changed\n`);
    world.sh(checkout, "git", "add", "-A");
    world.sh(checkout, "git", "commit", "--quiet", "-m", `feat: sum\n\nTicket: ${TICKET}`);
    const verify = await cli("verify", TICKET);
    expect([verify.code, verify.json.status]).toEqual([1, "FAIL"]);
    expect(verify.json.tdd.findings[0]).toMatchObject({ reason: "tdd-policy-write" });
  });
});

describe("a structured vitest-format runner with {changed}", () => {
  // A stand-in for `vitest run --reporter=json --outputFile={report} <files>`: it runs each named
  // file with bun and writes the vitest JSON shape the parser reads. No vitest dependency.
  const FAKE_VITEST = `
const [report, ...files] = process.argv.slice(2);
const { spawnSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const path = require("node:path");
const testResults = files.map((f) => {
  const r = spawnSync("bun", ["test", f], { encoding: "utf8" });
  const ok = r.status === 0;
  const missing = /Cannot find module/.test(r.stderr);
  return {
    name: path.resolve(f),
    status: ok ? "passed" : "failed",
    message: missing ? "Error: Cannot find module '../src/sum.ts'" : "",
    assertionResults: missing ? [] : [{
      ancestorTitles: [], title: "adds", fullName: "adds",
      status: ok ? "passed" : "failed",
      failureMessages: ok ? [] : ["AssertionError: expected 3"],
    }],
  };
});
writeFileSync(report, JSON.stringify({ numTotalTests: files.length, testResults }));
process.exit(testResults.every((t) => t.status === "passed") ? 0 : 1);
`;

  test("the selected files reach the runner and its structured report is judged", async () => {
    const checkout = await started(
      { kind: "vitest", run: ["node", "tools/fake-vitest.cjs", "{report}", "{changed}"] },
      (primary) => world.commitFile(primary, "tools/fake-vitest.cjs", FAKE_VITEST, "chore: runner"),
    );
    await cli("tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds", "--allow-missing");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    const red = await cli("tdd", "red", TICKET);
    expect([red.code, red.json.classification]).toEqual([0, "accepted"]);
    write(checkout, "src/sum.ts", SUM_IMPL);
    const green = await cli("tdd", "green", TICKET);
    expect([green.code, green.json.classification]).toEqual([0, "accepted"]);
    expect(green.json.tests).toEqual(["test/sum.test.ts::adds"]);
  });
});

describe("paths, not filters", () => {
  test("a selected file does not also run a base file whose path contains it", async () => {
    // bun test treats a bare argument as a substring filter: "test/sum.test.ts" would also run
    // "legacy/test/sum.test.ts". The ./ prefix makes it a path.
    const checkout = await started({}, (primary) =>
      world.commitFile(primary, "legacy/test/sum.test.ts", BROKEN, "test: legacy"),
    );
    await cli("tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds", "--allow-missing");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    const red = await cli("tdd", "red", TICKET);
    expect([red.code, red.json.classification]).toEqual([0, "accepted"]);
  });
});

describe("deletion of a base test file", () => {
  test("is reported in the selection and never passed to the runner", async () => {
    const checkout = await started({}, (primary) =>
      world.commitFile(primary, "test/legacy.test.ts", BROKEN, "test: legacy"),
    );
    await cli("tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds", "--allow-missing");
    rmSync(path.join(checkout, "test/legacy.test.ts"));
    write(checkout, "test/sum.test.ts", SUM_TEST);
    expect((await cli("tdd", "red", TICKET)).code).toBe(0);
    expect((await stored())?.cycles[0]?.evidence[0]?.selection).toMatchObject({
      files: ["test/sum.test.ts"],
      deleted: ["test/legacy.test.ts"],
    });
  });
});

describe("a fixed command is unchanged", () => {
  test("without {changed} nothing is selected and the whole command runs as before", async () => {
    const checkout = await started({
      run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
    });
    await cli("tdd", "begin", TICKET, "--criterion", "AC-1", "--expect", "adds", "--allow-missing");
    write(checkout, "test/sum.test.ts", SUM_TEST);
    expect((await cli("tdd", "red", TICKET)).code).toBe(0);
    expect((await stored())?.cycles[0]?.evidence[0]?.selection).toBeUndefined();
  });
});
