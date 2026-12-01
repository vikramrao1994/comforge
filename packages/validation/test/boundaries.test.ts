import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRAPH_SCHEMA, GraphError, LIMITS, parseGraph } from "../src/graph.ts";
import { globToRegExp, isSafeRelativePath, joinRelative } from "../src/paths.ts";
import { PolicyError, parseArchitecturePolicy, parseHygienePolicy } from "../src/policy.ts";
import { parseStaged } from "../src/repository.ts";
import { fixture } from "./fixtures.ts";

const graph = (overrides: Record<string, unknown> = {}) => ({
  schema: GRAPH_SCHEMA,
  analyzers: [{ id: "ts", language: "typescript", status: "complete" }],
  files: [{ path: "src/a.ts", analyzer: "ts", language: "typescript", parsed: true }],
  edges: [
    {
      from: "src/a.ts",
      to: "src/b.ts",
      specifier: "./b",
      kind: "runtime",
      relation: "import",
      resolution: "resolved",
      analyzer: "ts",
    },
  ],
  diagnostics: [],
  ...overrides,
});
const issuesOf = (fn: () => unknown): readonly string[] => {
  try {
    fn();
  } catch (error) {
    if (error instanceof GraphError || error instanceof PolicyError) return error.issues;
    throw error;
  }
  throw new Error("expected a rejection");
};

describe("untrusted graphs", () => {
  test("a valid graph parses", () => {
    expect(parseGraph(graph()).edges.length).toBe(1);
  });

  test.each([
    [
      "path escape",
      { files: [{ path: "../etc/passwd", analyzer: "ts", language: "x", parsed: true }] },
    ],
    [
      "absolute path",
      {
        edges: [
          {
            from: "/etc/passwd",
            specifier: "x",
            kind: "runtime",
            relation: "import",
            resolution: "external",
            analyzer: "ts",
          },
        ],
      },
    ],
    [
      "backslash path",
      { files: [{ path: "src\\a.ts", analyzer: "ts", language: "x", parsed: true }] },
    ],
    [
      "`to` on an unresolved edge",
      {
        edges: [
          {
            from: "src/a.ts",
            to: "src/b.ts",
            specifier: "x",
            kind: "runtime",
            relation: "import",
            resolution: "unresolved",
            analyzer: "ts",
          },
        ],
      },
    ],
    [
      "unknown edge kind",
      {
        edges: [
          {
            from: "src/a.ts",
            specifier: "x",
            kind: "network",
            relation: "import",
            resolution: "external",
            analyzer: "ts",
          },
        ],
      },
    ],
    [
      "extra key",
      {
        edges: [
          {
            from: "src/a.ts",
            specifier: "x",
            kind: "runtime",
            relation: "import",
            resolution: "external",
            analyzer: "ts",
            exec: "rm -rf /",
          },
        ],
      },
    ],
    [
      "oversize text",
      {
        edges: [
          {
            from: "src/a.ts",
            specifier: "x".repeat(LIMITS.text + 1),
            kind: "runtime",
            relation: "import",
            resolution: "external",
            analyzer: "ts",
          },
        ],
      },
    ],
    ["wrong schema", { schema: "comforge-dependency-graph/v0" }],
  ])("rejects %s", (_name, overrides) => {
    expect(() => parseGraph(graph(overrides))).toThrow(GraphError);
  });

  test("rejects entries naming an undeclared analyzer and duplicate files", () => {
    expect(
      issuesOf(() =>
        parseGraph(
          graph({ files: [{ path: "src/a.ts", analyzer: "ghost", language: "x", parsed: true }] }),
        ),
      ),
    ).toEqual(["file src/a.ts names undeclared analyzer ghost"]);
    const ghostEdge = {
      from: "src/a.ts",
      specifier: "x",
      kind: "runtime",
      relation: "import",
      resolution: "external",
      analyzer: "ghost",
    };
    expect(issuesOf(() => parseGraph(graph({ edges: [ghostEdge] })))).toEqual([
      "an entry names undeclared analyzer ghost",
    ]);
    expect(
      issuesOf(() => parseGraph(graph({ files: [graph().files[0], graph().files[0]] }))),
    ).toEqual(["file src/a.ts is listed twice"]);
  });
});

describe("policies", () => {
  const hygiene = (rules: unknown[], extra: Record<string, unknown> = {}) =>
    JSON.stringify({ schema: "comforge-hygiene-policy/v1", rules, ...extra });

  test("duplicate rule ids are refused", () => {
    const rule = { id: "same", type: "large-file", severity: "warning", maxBytes: 10 };
    expect(issuesOf(() => parseHygienePolicy(hygiene([rule, rule]), "p.json"))).toEqual([
      'rules: duplicate rule id "same"',
    ]);
  });

  test("unknown keys, unknown types and escaping globs are refused", () => {
    expect(() =>
      parseHygienePolicy(
        hygiene([{ id: "x", type: "large-file", severity: "warning", maxBytes: 1, script: "x" }]),
        "p.json",
      ),
    ).toThrow(PolicyError);
    expect(() =>
      parseHygienePolicy(hygiene([{ id: "x", type: "delete-files", severity: "error" }]), "p.json"),
    ).toThrow(PolicyError);
    expect(() =>
      parseHygienePolicy(
        hygiene([{ id: "x", type: "duplicate-content", severity: "warning", files: ["../**"] }]),
        "p.json",
      ),
    ).toThrow(PolicyError);
    expect(() =>
      parseHygienePolicy(
        hygiene([], { pathSets: { s: [{ path: "/etc/passwd", reason: "nope" }] } }),
        "p.json",
      ),
    ).toThrow(PolicyError);
  });

  test("bad regular expressions and unknown path sets are refused at load", () => {
    expect(
      issuesOf(() =>
        parseHygienePolicy(
          hygiene([
            {
              id: "r",
              type: "required-pattern",
              severity: "warning",
              files: ["docs/**"],
              regex: "(",
            },
          ]),
          "p.json",
        ),
      )[0],
    ).toContain("rules.0 (r)");
    expect(
      issuesOf(() =>
        parseHygienePolicy(
          hygiene([{ id: "e", type: "path-exists", severity: "error", set: "nope" }]),
          "p.json",
        ),
      ),
    ).toEqual(['rules.0 (e): unknown path set "nope"']);
  });

  test("an exception without a reason is refused", () => {
    expect(() =>
      parseArchitecturePolicy(
        JSON.stringify({
          schema: "comforge-architecture-policy/v1",
          domains: [],
          rules: [
            {
              id: "d",
              type: "domain-dependencies",
              severity: "error",
              exceptions: [{ fromDomain: "a", toFile: "src/x.ts" }],
            },
          ],
        }),
        "p.json",
      ),
    ).toThrow(PolicyError);
  });

  test("invalid JSON is a policy error, not a crash", () => {
    expect(() => parseHygienePolicy("{", "p.json")).toThrow(PolicyError);
  });

  test("a TypeScript-only rule needs the TypeScript analyzer configured", () => {
    expect(
      issuesOf(() =>
        parseArchitecturePolicy(
          JSON.stringify({
            schema: "comforge-architecture-policy/v1",
            domains: [],
            rules: [
              {
                id: "w",
                type: "typescript/bundler-ignore-local",
                severity: "error",
                from: ["src/**"],
              },
            ],
          }),
          "p.json",
        ),
      ),
    ).toEqual(["rules: typescript/bundler-ignore-local needs analyzers.typescript"]);
  });
});

describe("repository containment", () => {
  const outside = mkdtempSync(join(tmpdir(), "comforge-outside-"));
  writeFileSync(join(outside, "secret.txt"), "secret");
  const fx = fixture({ "docs/a.md": "inside\n" });
  fx.link("docs/escape.txt", join(outside, "secret.txt"));
  fx.link("docs/escape-dir", outside);
  afterAll(() => {
    fx.cleanup();
    rmSync(outside, { recursive: true, force: true });
  });

  test("a symlink out of the root is never read, hashed or sized", () => {
    const repo = fx.repo();
    expect(repo.readText("docs/escape.txt")).toBeUndefined();
    expect(repo.sha256("docs/escape.txt")).toBeUndefined();
    expect(repo.size("docs/escape.txt")).toBeUndefined();
    expect(repo.readText("docs/a.md")).toBe("inside\n");
  });

  test("walks never follow symlinks", () => {
    expect(fx.repo().walk(["docs"], { ignoreDirectories: [], archiveDirectories: [] })).toEqual([
      "docs/a.md",
    ]);
  });

  test("escaping paths are refused outright", () => {
    const repo = fx.repo();
    for (const p of ["../x", "/etc/passwd", "docs/../../x", "docs\\a.md"]) {
      expect(repo.readText(p)).toBeUndefined();
      expect(repo.exists(p)).toBe(false);
    }
  });
});

describe("paths and globs", () => {
  test("safe relative paths", () => {
    expect(["src/a.ts", "a", "docs/"].map(isSafeRelativePath)).toEqual([true, true, true]);
    expect(
      ["", "/a", "../a", "a/../b", "a//b", "./a", "C:/x", "a\\b"].map(isSafeRelativePath),
    ).toEqual(Array(8).fill(false));
    expect(joinRelative("src/a", "../../../x")).toBeUndefined();
  });

  test.each([
    ["src/**", "src/a/b.ts", true],
    ["src/**", "srcx/a.ts", false],
    ["src/**/*.{ts,tsx}", "src/a.tsx", true],
    ["src/**/*.{ts,tsx}", "src/a/b/c.ts", true],
    ["src/*.ts", "src/a/b.ts", false],
    ["docs/", "docs/x/y.md", true],
    ["**/docs/*/**/archive/**", "docs/a/archive/x.md", true],
    ["**/docs/*/**/archive/**", "docs/archive/x.md", false],
    ["**/docs/*/**/archive/**", "pkg/docs/a/b/archive/x.md", true],
    ["a?c", "abc", true],
    ["file.ts", "file.ts", true],
  ])("%s matches %s: %s", (glob, path, expected) => {
    expect(globToRegExp(glob).test(path)).toBe(expected);
  });
});

test("staged changes parse from NUL-delimited output, including renames and odd names", () => {
  expect(
    parseStaged("M\0src/a b.ts\0R100\0old\tname.ts\0new.ts\0D\0gone.ts\0A\0line\nbreak.ts\0"),
  ).toEqual([
    { path: "src/a b.ts", status: "M" },
    { path: "new.ts", status: "R", renamedFrom: "old\tname.ts" },
    { path: "gone.ts", status: "D" },
    { path: "line\nbreak.ts", status: "A" },
  ]);
});
