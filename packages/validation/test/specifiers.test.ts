import { afterAll, describe, expect, test } from "bun:test";
import { runArchitecture } from "../src/architecture.ts";
import { exitStatus, type Report } from "../src/contracts.ts";
import { parseArchitecturePolicy } from "../src/policy.ts";
import { matchesSpecifier, specifierPatternProblem } from "../src/specifiers.ts";
import { fixture } from "./fixtures.ts";

describe("external specifier matching", () => {
  test.each([
    ["typescript", "typescript", true],
    ["typescript/lib/tsc", "typescript", true],
    ["typescript-eslint", "typescript", false],
    ["@comforge/cli", "@comforge/cli", true],
    ["@comforge/cli/package.json", "@comforge/cli", true],
    ["@comforge/cli-extra", "@comforge/cli", false],
    ["@comforge/validation", "@comforge/*", true],
    ["@comforgex/cli", "@comforge/*", false],
    ["@comforge/cli/dist/x.js", "@comforge/cli/dist", true],
    ["@comforge/cli", "@comforge/cli/dist", false],
    ["fs", "node:fs", true],
    ["node:fs", "fs", true],
    ["fs/promises", "node:fs", true],
    ["node:fs/promises", "fs", true],
    ["fsevents", "fs", false],
    ["bun:sqlite", "bun:sqlite", true],
    ["bun:test", "bun:sqlite", false],
    ["./typescript", "typescript", false],
    ["/abs/typescript", "typescript", false],
  ])("%s against %s → %p", (specifier, pattern, expected) => {
    expect(matchesSpecifier(specifier, pattern)).toBe(expected);
  });

  test("Rust paths split on ::", () => {
    expect(matchesSpecifier("serde::de::Visitor", "serde", "rust")).toBe(true);
    expect(matchesSpecifier("serde_json::Value", "serde", "rust")).toBe(false);
    expect(matchesSpecifier("serde::de::Visitor", "serde::de", "rust")).toBe(true);
    expect(matchesSpecifier("serde::Serialize", "serde::de", "rust")).toBe(false);
  });

  test("unsupported pattern forms are named, never accepted", () => {
    for (const bad of ["*", "**", "@comforge/**", "node_modules/typescript", "./x", "pkg/*", "@/x"])
      expect(specifierPatternProblem(bad)).toBeString();
    for (const good of ["typescript", "@comforge/*", "@comforge/cli/dist", "node:fs", "bun:sqlite"])
      expect(specifierPatternProblem(good)).toBeUndefined();
  });
});

// The eight cases from a consumer audit (published 0.1.0 missed six), plus the forms
// the corrected rules must cover. One import per line; the line number is the case.
const fx = fixture({
  "src/internal.ts": "export const internal = 3;\n",
  "src/pure/util.ts": "export const util = 2;\n",
  "src/pure/clean.ts": 'import { util } from "./util";\nexport const c = util;\n',
  "src/pure/violations.ts": [
    'import ts from "typescript";',
    'import { Project } from "ts-morph";',
    'import "@comforge/cli/package.json";',
    'import { readFileSync } from "node:fs";',
    'import { internal } from "../internal";',
    'import lint from "typescript-eslint";',
    "export const v = [ts, Project, readFileSync, internal, lint];",
  ].join("\n"),
  "src/pure/forms.ts": [
    'import fs from "fs";',
    'import type { Project } from "ts-morph";',
    'export { Node } from "ts-morph";',
    'export * as tsAll from "typescript";',
    'const lazy = () => import("@comforge/cli");',
    'const req = require("@comforge/validation/dist/index.js");',
    "export const f = [fs, lazy, req] as unknown as Project[];",
  ].join("\n"),
});
afterAll(() => fx.cleanup());

const base = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { typescript: { extensions: [".ts"] } },
  domains: [
    { id: "lib", root: "src/pure", description: "library" },
    { id: "app", root: "src/internal.ts", description: "application" },
  ],
};
const owners = [{ path: "src/internal.ts", reason: "fixture owner" }];
const policyWith = (rule: Record<string, unknown>) =>
  parseArchitecturePolicy(
    JSON.stringify({ ...base, rules: [{ id: "r", severity: "error", ...rule }] }),
    "comforge.architecture.json",
  );
/** The schema issues a refused policy reports (the message only names the file). */
const loadIssues = (rule: Record<string, unknown>): string => {
  try {
    policyWith(rule);
  } catch (error) {
    return JSON.stringify((error as { issues?: unknown }).issues ?? error);
  }
  return "loaded";
};
const validate = (rule: Record<string, unknown>) =>
  runArchitecture({ repo: fx.repo(), loaded: policyWith(rule), mode: "validate" });
const lines = (report: Report, file: string) =>
  report.findings
    .filter((f) => f.rule === "r" && f.path === file)
    .map((f) => f.line)
    .sort((a, b) => (a ?? 0) - (b ?? 0));
const rd = (fields: Record<string, unknown>) => ({
  type: "restricted-dependency",
  from: ["src/pure/**"],
  ...fields,
});
const ro = (from: string, specifiers: string[], extra: Record<string, unknown> = { owners }) => ({
  type: "resource-ownership",
  from: [from],
  specifiers,
  ...extra,
});

describe("restricted-dependency", () => {
  test("a repository-file target still fires (audited positive control)", async () => {
    const report = await validate(rd({ to: ["src/internal.ts"] }));
    expect(lines(report, "src/pure/violations.ts")).toEqual([5]);
    expect(exitStatus(report)).toBe(1);
  });

  test.each([
    ["bare package", ["typescript"], [1]],
    ["scoped package, subpath import", ["@comforge/cli"], [3]],
    ["scope wildcard", ["@comforge/*"], [3]],
    ["built-in with node:", ["node:fs"], [4]],
    ["built-in without node:", ["fs"], [4]],
  ])("packages: %s", async (_name, packages, expected) => {
    const report = await validate(rd({ packages }));
    expect(lines(report, "src/pure/violations.ts")).toEqual(expected);
    expect(exitStatus(report)).toBe(1);
  });

  test("no prefix collision: typescript does not match typescript-eslint", async () => {
    const report = await validate(
      rd({ packages: ["typescript"], from: ["src/pure/violations.ts"] }),
    );
    expect(report.findings.map((f) => f.message).join("\n")).not.toContain("typescript-eslint");
  });

  test("import forms: alias, re-export, namespace re-export, dynamic, require; type-only kept by ignoreKinds", async () => {
    const report = await validate(
      rd({
        from: ["src/pure/forms.ts"],
        packages: ["node:fs", "ts-morph", "typescript", "@comforge/*"],
        ignoreKinds: ["type"],
      }),
    );
    expect(lines(report, "src/pure/forms.ts")).toEqual([1, 3, 4, 5, 6]);
  });

  test("forbidding a package that is genuinely absent passes", async () => {
    const report = await validate(rd({ packages: ["left-pad"] }));
    expect(report.outcome).toBe("pass");
    expect(report.findings).toEqual([]);
  });

  test("an allowed import passes (negative control)", async () => {
    const report = await validate(rd({ from: ["src/pure/clean.ts"], packages: ["typescript"] }));
    expect(report.findings).toEqual([]);
  });

  test("a package written in `to` is reported at the rule's severity, never a silent pass", async () => {
    const report = await validate(rd({ to: ["typescript"] }));
    const f = report.findings.find((x) => x.rule === "policy/unmatched-target");
    expect(f).toMatchObject({ severity: "error", code: "package-as-path" });
    expect(f?.message).toContain("`packages`");
    expect(exitStatus(report)).toBe(1);
  });

  test("a repository glob that matches no file is a warning naming the rule", async () => {
    const report = await validate(rd({ to: ["src/gone/**"] }));
    expect(report.findings).toEqual([
      expect.objectContaining({
        rule: "policy/unmatched-target",
        severity: "warning",
        code: "no-file",
      }),
    ]);
  });

  test.each([
    [{ to: ["node_modules/**"] }, "names an installed or built-in package"],
    [{ to: ["node:fs"] }, "names an installed or built-in package"],
    [{ packages: ["node_modules/typescript"] }, "installed package paths are not analyzed"],
    [{ packages: ["@comforge/**"] }, "scoped package pattern"],
    [{ packages: ["*"] }, "wildcards other than"],
    [{}, "names nothing to restrict"],
  ])("refuses an unsupported policy at load: %j", (fields, message) => {
    expect(loadIssues(rd(fields))).toContain(message);
  });

  test("an exception names the matched package specifier", async () => {
    const report = await validate(
      rd({
        packages: ["typescript"],
        exceptions: [{ path: "src/pure/violations.ts", target: "typescript", reason: "reviewed" }],
      }),
    );
    expect(lines(report, "src/pure/violations.ts")).toEqual([]);
    expect(report.findings.filter((f) => f.rule === "policy/unused-exception")).toEqual([]);
  });
});

describe("resource-ownership", () => {
  test("subpaths and the fs/node:fs alias are the resource (audited misses)", async () => {
    const report = await validate(
      ro("src/pure/violations.ts", ["typescript", "ts-morph", "@comforge/cli", "node:fs"]),
    );
    expect(lines(report, "src/pure/violations.ts")).toEqual([1, 2, 3, 4]);
  });

  test("import forms; type-only stays exempt by default", async () => {
    const report = await validate(
      ro("src/pure/forms.ts", [
        "node:fs",
        "ts-morph",
        "typescript",
        "@comforge/cli",
        "@comforge/validation",
      ]),
    );
    expect(lines(report, "src/pure/forms.ts")).toEqual([1, 3, 4, 5, 6]);
  });

  test("an explicit no-owner rule needs a reason and names it", async () => {
    const report = await validate(
      ro("src/**", ["@comforge/*"], { unowned: "Comforge is development tooling only" }),
    );
    expect(lines(report, "src/pure/violations.ts")).toEqual([3]);
    expect(report.findings[0]?.message).toContain(
      "no file may: Comforge is development tooling only",
    );
    expect(loadIssues(ro("src/**", ["@comforge/*"], {}))).toContain("exactly one");
    expect(
      loadIssues(ro("src/**", ["@comforge/*"], { owners, unowned: "both is ambiguous" })),
    ).toContain("exactly one");
  });

  test("negative control and a missing resource file", async () => {
    const clean = await validate(ro("src/pure/clean.ts", ["typescript"]));
    expect(clean.findings).toEqual([]);
    const missing = await validate({
      type: "resource-ownership",
      from: ["src/**"],
      files: ["src/gone.ts"],
      owners,
    });
    expect(missing.findings).toEqual([
      expect.objectContaining({ rule: "policy/unmatched-target", code: "no-file" }),
    ]);
  });
});
