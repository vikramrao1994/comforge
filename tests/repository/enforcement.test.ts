import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { checkEnforcement, checkEnforcementMap, ENFORCEMENT_MAP, enforcementRows, INVARIANT_CLASSES } from "../../tooling/enforcement";
import { CHECKS } from "../../tooling/validate";

// docs/contributing/enforcement.md maps each invariant to what enforces it. The map is checked
// against the repository, so it cannot promise a check that does not exist or omit one that does.

const REPO = path.resolve(import.meta.dir, "../..");
const map = readFileSync(path.join(REPO, ENFORCEMENT_MAP), "utf8");
const checks = Object.keys(CHECKS);
const exists = (p: string) => existsSync(path.join(REPO, p));
const SECTIONS = INVARIANT_CLASSES.map((s) => `\n## ${s}\n`).join("");
const table = (...rows: string[]) => `${SECTIONS}\n| Invariant | Enforced by | Kind | Notes |\n|---|---|---|---|\n${rows.join("\n")}\n`;
const all = checks.map((c) => `\`validate ${c}\``).join(", ");

describe("the invariant → enforcement map", () => {
  test("is true of this repository: every blocking row is enforced by something that exists, every validator is listed", () => {
    expect(checkEnforcement(checks)).toEqual([]);
    const rows = enforcementRows(map);
    expect(rows.length).toBeGreaterThanOrEqual(30);
    const kinds = new Set(rows.map((r) => r.kind));
    expect([...kinds].sort()).toEqual(["advisory", "blocking"]);
    // The distinction is real: some rules are only advisory, and the map says so.
    expect(rows.filter((r) => r.kind === "advisory").length).toBeGreaterThanOrEqual(8);
  });

  test("the entry-point table is not read as invariants", () => {
    expect(enforcementRows(map).some((r) => r.invariant.includes("bun run validate"))).toBe(false);
  });

  test("a blocking row without enforcement, with a missing file or an unknown validator fails", () => {
    expect(checkEnforcementMap(table(`| x | ${all} | blocking | |`, "| rule | a skill says so | blocking | |"), checks, exists)).toEqual([
      `${ENFORCEMENT_MAP}:${SECTIONS.split("\n").length + 4}: a blocking invariant names the validator, test, hook or workflow that enforces it`,
    ]);
    const missing = checkEnforcementMap(table(`| x | ${all} | blocking | |`, "| rule | `tests/repository/gone.test.ts` | blocking | |"), checks, exists);
    expect(missing.join("\n")).toContain("tests/repository/gone.test.ts does not exist");
    expect(missing.length).toBe(2);
    expect(checkEnforcementMap(table(`| x | ${all}, \`validate nothing\` | blocking | |`), checks, exists)).toEqual([
      expect.stringContaining("`validate nothing` is not a validator of tooling/validate.ts"),
    ]);
  });

  test("an advisory row may name only guidance; a kind must be one of the two", () => {
    expect(checkEnforcementMap(table(`| x | ${all} | blocking | |`, "| rule | skill `contributor-testing` | advisory | |"), checks, exists)).toEqual([]);
    expect(checkEnforcementMap(table(`| x | ${all} | blocking | |`, "| rule | `CLAUDE.md` | enforced | |"), checks, exists)).toEqual([
      expect.stringContaining('kind must be blocking or advisory, not "enforced"'),
    ]);
  });

  test("a validator the map does not list, a missing invariant class and an empty map fail", () => {
    const unlisted = checkEnforcementMap(table(`| x | ${all} | blocking | |`), [...checks, "newcheck"], exists);
    expect(unlisted).toEqual([`${ENFORCEMENT_MAP}: validator "newcheck" enforces something the map does not list`]);
    const noSection = checkEnforcementMap(table(`| x | ${all} | blocking | |`).replace("\n## Test selection\n", "\n"), checks, exists);
    expect(noSection).toEqual([`${ENFORCEMENT_MAP}: missing section "Test selection"`]);
    expect(checkEnforcementMap(SECTIONS, [], exists)).toEqual([`${ENFORCEMENT_MAP}: no invariant rows`]);
  });
});
