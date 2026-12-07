import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { checkBoundaries, checkDocs, checkHarness, checkRouting, checkSkills, skillNames } from "../../tooling/checks";
import { CHECKS } from "../../tooling/validate";

// Routing is judged by the published `@comforge/cli` routing of harness/ (`bun run harness:install`).
const installed = existsSync(path.resolve(import.meta.dir, "../../harness/node_modules/@comforge/cli/dist/routing.js"));

// The repository's own guardrails: agent context, skills, docs and package boundaries are
// enforced by these checks (also `bun run validate` and CI), not by prompt instructions alone.
describe("repository validators", () => {
  test.skipIf(!installed)("context routing: schema, unique triggers, existing files, skills and docs, and the evaluation set", async () => {
    expect(await checkRouting()).toEqual([]);
  });
  test("routing reuses the published matcher, never the workspace candidate's source", () => {
    for (const file of ["tooling/checks.ts", "tooling/route.ts"]) {
      const text = readFileSync(path.resolve(import.meta.dir, "../..", file), "utf8");
      expect([file, text.includes("packages/cli/src/routing")]).toEqual([file, false]);
    }
  });
  test("skills: frontmatter, required sections, an executable example, listed in the index", () => {
    expect(checkSkills()).toEqual([]);
  });
  test("there are consumer and contributor skills", () => {
    const names = skillNames();
    expect(names.filter((n) => n.startsWith("comforge-")).length).toBeGreaterThanOrEqual(9);
    expect(names.filter((n) => n.startsWith("contributor-")).length).toBeGreaterThanOrEqual(8);
  });
  test("documentation: every relative link resolves and every page is indexed", () => {
    expect(checkDocs()).toEqual([]);
  });
  test("package boundaries: core is pure, siblings by declared name, no repository-internal imports", () => {
    expect(checkBoundaries()).toEqual([]);
  });
  test("the harness is an exact published release, isolated from the workspace candidates", () => {
    expect(checkHarness()).toEqual([]);
  });
  test("every validator has a name the enforcement map and the knowledge manifest can cite", () => {
    for (const name of ["knowledge", "enforcement", "architecture", "boundaries", "disclosure", "routing"]) expect(Object.keys(CHECKS)).toContain(name);
  });
});
