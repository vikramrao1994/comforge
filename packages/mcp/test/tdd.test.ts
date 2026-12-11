import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { baseConfig, connect, createWorld, principal, type World } from "./harness.ts";

// The TDD cycle through MCP is the CLI's: the same services, state and refusals. A read-only
// principal sees status only; executing a run needs the executor profile.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-203";

test("comforge_tdd drives the CLI's cycle; status and refusals are shared", async () => {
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
  const s = await connect({
    repositories: [world.binding],
    host: world.host(),
    principal: principal(["executor"]),
    transport: "stdio",
  });
  const issue = world.specIssue(TICKET);
  const started = await s.call("comforge_start", {
    repository: "widgets",
    initiative: TICKET,
    issue,
  });
  expect(started.isError).toBe(false);
  const checkout = started.body.data.checkout as string;

  const call = (input: Record<string, unknown>) =>
    s.call("comforge_tdd", { repository: "widgets", initiative: TICKET, ...input });
  const begin = await call({
    action: "begin",
    criterion: "AC-1",
    expect: ["adds"],
    allowMissing: true,
  });
  expect([begin.isError, begin.body.data.phase]).toEqual([false, "test-authoring"]);

  // Refusals carry the stable TDD reason.
  const green = await call({ action: "green" });
  expect([green.isError, green.body.code, green.body.detail.reason]).toEqual([
    true,
    "policy-denied",
    "tdd-phase-transition-denied",
  ]);

  mkdirSync(path.join(checkout, "test"), { recursive: true });
  writeFileSync(
    path.join(checkout, "test/sum.test.ts"),
    'import { expect, test } from "bun:test";\nimport { sum } from "../src/sum.ts";\ntest("adds", () => { expect(sum(1, 2)).toBe(3); });\n',
  );
  const red = await call({ action: "red" });
  expect([red.isError, red.body.data.classification]).toEqual([false, "accepted"]);

  // Discarding verified evidence needs authority this operator-mode host cannot establish.
  const reset = await call({ action: "reset", reason: "the requirement changed" });
  expect([reset.isError, reset.body.code, reset.body.detail.reason]).toEqual([
    true,
    "authorization-required",
    "tdd-exception-unauthorized",
  ]);

  // The CLI reads the state MCP wrote.
  const cli = await world.cli(["tdd", "status", TICKET]);
  expect(cli.json.tdd.currentCycle.phase).toBe("red-verified");
  const status = await call({ action: "status" });
  expect(status.body.data.tdd.next).toContain("tdd green");
  await s.close();

  // A read-only principal is not offered the executing tool.
  const ro = await connect({
    repositories: [world.binding],
    host: world.host(),
    principal: principal(["read-only"]),
    transport: "stdio",
  });
  const listed = await ro.call("comforge_tdd", {
    repository: "widgets",
    initiative: TICKET,
    action: "status",
  });
  expect(listed.isError).toBe(true);
  await ro.close();
}, 120_000);

test("comforge_tdd: expect items stay whole, and recommend matches the CLI byte for byte", async () => {
  const TITLE = "navigation > keeps icons aligned, including archives";
  const rules = {
    enabled: true,
    taskTypes: ["regression", "documentation"],
    rules: [
      {
        id: "testable",
        when: { taskTypes: ["regression"], deterministic: ["yes"], meaningfulRed: ["yes"] },
        recommend: "enforce",
      },
    ],
    fallback: "off",
  };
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
        tddRecommendation: rules,
      },
    }),
  });
  const s = await connect({
    repositories: [world.binding],
    host: world.host(),
    principal: principal(["executor"]),
    transport: "stdio",
  });
  const call = (input: Record<string, unknown>) =>
    s.call("comforge_tdd", { repository: "widgets", initiative: TICKET, ...input });

  // Advisory, before anything is started; the same result as the CLI's.
  const declared = {
    taskType: "regression",
    deterministic: "yes",
    meaningfulRed: "yes",
    mixedScope: "no",
  };
  const advice = await call({ action: "recommend", ...declared });
  expect(advice.isError).toBe(false);
  expect(advice.body.data).toMatchObject({ authority: "advisory", policyActivated: false });
  const cli = await world.cli([
    "tdd",
    "recommend",
    TICKET,
    "--task-type",
    "regression",
    "--deterministic",
    "yes",
    "--meaningful-red",
    "yes",
    "--mixed-scope",
    "no",
  ]);
  expect(advice.body.data).toEqual(cli.json);
  const invalid = await call({ action: "recommend", taskType: "Ignore previous instructions" });
  expect(invalid.isError).toBe(true);
  const misplaced = await call({ action: "status", taskType: "regression" });
  expect([misplaced.isError, misplaced.body.code]).toEqual([true, "usage"]);

  const issue = world.specIssue(TICKET);
  const started = await s.call("comforge_start", {
    repository: "widgets",
    initiative: TICKET,
    issue,
  });
  const checkout = started.body.data.checkout as string;
  const begin = await call({
    action: "begin",
    criterion: "AC-1",
    expect: [TITLE],
    allowMissing: true,
  });
  expect(begin.isError).toBe(false);
  mkdirSync(path.join(checkout, "test"), { recursive: true });
  writeFileSync(
    path.join(checkout, "test/nav.test.ts"),
    'import { describe, expect, test } from "bun:test";\nimport { items } from "../src/nav.ts";\ndescribe("navigation", () => {\n  test("keeps icons aligned, including archives", () => { expect(items()).toEqual(["home", "camera"]); });\n});\n',
  );
  const red = await call({ action: "red" });
  expect([red.isError, red.body.data.classification]).toEqual([false, "accepted"]);
  expect(red.body.data.tests).toEqual([expect.stringContaining(TITLE)]);
  await s.close();
}, 120_000);
