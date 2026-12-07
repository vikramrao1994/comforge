import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkArchitecture } from "../../tooling/enforcement";
import { PACKAGE_IDS } from "../../tooling/release/packages";

// The package boundaries as data (comforge.architecture.json), judged by the PUBLISHED
// `comforge architecture validate` of harness/: the repository uses its own released engine.

const REPO = path.resolve(import.meta.dir, "../..");
const installed = existsSync(path.join(REPO, "harness/node_modules/@comforge/validation"));
const policy = JSON.parse(readFileSync(path.join(REPO, "comforge.architecture.json"), "utf8")) as {
  domains: { id: string; root: string; mayImport?: string[] }[];
};
const scratch = mkdtempSync(path.join(tmpdir(), "comforge-architecture-policy-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const variant = (name: string, change: (p: typeof policy) => void) => {
  const copy = structuredClone(policy);
  change(copy);
  const file = path.join(scratch, `${name}.json`);
  writeFileSync(file, JSON.stringify(copy));
  return file;
};
const domain = (p: typeof policy, id: string) => p.domains.find((d) => d.id === id) as (typeof policy)["domains"][number];

describe("comforge.architecture.json", () => {
  test("has one domain per package, and its edges are the packages' declared dependencies", () => {
    for (const id of PACKAGE_IDS) {
      const d = domain(policy, id);
      expect(d?.root).toBe(`packages/${id}/src`);
      const manifest = JSON.parse(readFileSync(path.join(REPO, "packages", id, "package.json"), "utf8")) as {
        dependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      const declared = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })
        .filter((n) => n.startsWith("@comforge/"))
        .map((n) => n.slice("@comforge/".length))
        .sort();
      expect([id, [...(d.mayImport ?? [])].sort()]).toEqual([id, declared]);
    }
    // No package may import repository tooling or tests; tooling never imports tests.
    for (const id of PACKAGE_IDS) for (const outside of ["tooling", "tests"]) expect(domain(policy, id).mayImport ?? []).not.toContain(outside);
    expect(domain(policy, "tooling").mayImport).not.toContain("tests");
    expect(domain(policy, "core").mayImport ?? []).toEqual([]);
  });

  test.skipIf(!installed)(
    "the published engine passes the committed policy with complete facts",
    () => {
      expect(checkArchitecture()).toEqual([]);
    },
    60_000,
  );

  test.skipIf(!installed)(
    "the published engine fails when an existing edge is no longer allowed",
    () => {
      const problems = checkArchitecture(variant("github-without-core", (p) => Object.assign(domain(p, "github"), { mayImport: [] })));
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.join("\n")).toContain("package-dependencies");
      expect(problems.join("\n")).toContain("github -> core is not in github's mayImport");
      const tests = checkArchitecture(variant("tests-without-tooling", (p) => Object.assign(domain(p, "tests"), { mayImport: [...PACKAGE_IDS] })));
      expect(tests.join("\n")).toContain("tests -> tooling");
    },
    120_000,
  );

  test.skipIf(!installed)(
    "a domain root that does not exist fails instead of owning nothing",
    () => {
      const problems = checkArchitecture(variant("missing-root", (p) => Object.assign(domain(p, "core"), { root: "packages/core/missing" })));
      expect(problems.join("\n")).toContain('policy-integrity: domain "core" declares root "packages/core/missing", which does not exist');
    },
    60_000,
  );

  test.skipIf(!installed)(
    "a policy the engine cannot read is a failure, never a pass",
    () => {
      const file = path.join(scratch, "broken.json");
      writeFileSync(file, "{");
      expect(checkArchitecture(file).length).toBe(1);
      expect(checkArchitecture(path.join(scratch, "absent.json")).length).toBe(1);
    },
    60_000,
  );
});
