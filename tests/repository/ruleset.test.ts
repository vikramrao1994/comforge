import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { RULESET_FILE, type Ruleset, rulesetGaps, undeclaredChecks } from "../../tooling/verifyRuleset";

/** A GitHub Actions expression as it appears in the workflow text, e.g. `${{ matrix.os }}`. */
const expression = (name: string) => `\${{ ${name} }}`;

const ROOT = path.resolve(import.meta.dir, "../..");
const expected = JSON.parse(readFileSync(path.join(ROOT, RULESET_FILE), "utf8")) as Ruleset;
const ci = readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");

test("the declared ruleset satisfies itself, and the live one today (deletion and force-push only) does not", () => {
  expect(rulesetGaps(expected, expected)).toEqual([]);
  const today: Ruleset = {
    name: "protect-main",
    target: "branch",
    enforcement: "active",
    conditions: { ref_name: { include: ["refs/heads/main"], exclude: [] } },
    bypass_actors: [],
    rules: [{ type: "deletion" }, { type: "non_fast_forward" }],
  };
  expect(rulesetGaps(expected, today)).toEqual(["missing rule pull_request", "missing rule required_status_checks"]);
  expect(rulesetGaps(expected, { ...expected, enforcement: "evaluate", bypass_actors: [{}] })).toEqual([
    "enforcement is evaluate, not active",
    "1 bypass actor(s)",
  ]);
});

test("every required check is a job CI actually runs", () => {
  const checks = (
    expected.rules.find((r) => r.type === "required_status_checks")?.parameters?.required_status_checks as {
      context: string;
    }[]
  ).map((c) => c.context);
  const names = [...ci.matchAll(/^\s{4}name: (.+)$/gm)].map((m) => (m[1] as string).trim());
  const matrix = names.find((n) => n.includes(expression("matrix.os"))) as string;
  const expanded = names
    .filter((n) => n !== matrix)
    .concat(
      ["ubuntu-latest", "macos-latest"].flatMap((os) =>
        ["22", "24", "26"].map((node) => matrix.replace(expression("matrix.os"), os).replace(expression("matrix.node"), node)),
      ),
    );
  // Jobs that are deliberately not required: the classifier is guarded by the gate, which is
  // required, and the website job is skipped as a job when no website source changed.
  const notRequired = ["Impact routing", "Website · build, test, accessibility"];
  expect(checks.sort()).toEqual(expanded.filter((n) => !notRequired.includes(n)).sort());
  for (const name of notRequired) expect(expanded).toContain(name);
  expect(checks).toContain("CI gate");
});

test("stage 2 retires only the eight routed checks, and --exact tells the two stages apart", () => {
  const stage2 = JSON.parse(readFileSync(path.join(ROOT, ".github/rulesets/protect-main.stage-2.json"), "utf8")) as Ruleset;
  const contexts = (r: Ruleset) =>
    (r.rules.find((x) => x.type === "required_status_checks")?.parameters?.required_status_checks as { context: string }[]).map((c) => c.context);
  expect(contexts(stage2).sort()).toEqual(["CI gate", "Lint, types, repository validators, security"]);
  // Everything else is identical: no other protection is weakened.
  const withoutChecks = (r: Ruleset) => JSON.stringify({ ...r, rules: r.rules.filter((x) => x.type !== "required_status_checks") });
  expect(withoutChecks(stage2)).toBe(withoutChecks(expected));
  // Stage 1 live satisfies stage 2 (a superset), so only --exact shows it is not stage 2 yet.
  expect(rulesetGaps(stage2, expected)).toEqual([]);
  expect(undeclaredChecks(stage2, expected)).toHaveLength(8);
  expect(undeclaredChecks(stage2, stage2)).toEqual([]);
  // And stage 2 live does not satisfy stage 1: the per-job checks are missing.
  expect(rulesetGaps(expected, stage2)).toHaveLength(8);
});
