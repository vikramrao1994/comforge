import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AnalyzerUnavailable } from "../src/analyzers.ts";
import { exportArchitectureGraph, runArchitecture } from "../src/architecture.ts";
import { exitStatus, type Report } from "../src/contracts.ts";
import { createGoAnalyzer } from "../src/go.ts";
import {
  decodeStringLiteral,
  goodOSArchFile,
  headerMatches,
  importPathProblem,
  internalParent,
  matchTag,
  parseFileHeader,
  parseGoBuildExpr,
  parseGoMod,
  parseGoWork,
  parseModulesTxt,
  parsePlusBuildExpr,
} from "../src/goFacts.ts";
import { GO_STDLIB } from "../src/goStdlib.ts";
import type { DependencyGraph, GraphEdge } from "../src/graph.ts";
import { runHygiene } from "../src/hygiene.ts";
import { GoAnalyzerSchema, parseArchitecturePolicy, parseHygienePolicy } from "../src/policy.ts";
import type { StagedChange } from "../src/repository.ts";
import { matchesSpecifier } from "../src/specifiers.ts";
import { type Fixture, fixture } from "./fixtures.ts";
import { BROKEN, type GoFixture, REPLACE, SINGLE, WORKSPACE } from "./goFixtures.ts";

const LINUX = { goos: "linux", goarch: "amd64", cgo: false, tags: [] as string[] };
const options = (o: object = {}) => GoAnalyzerSchema.parse(o);

const fixtures: Fixture[] = [];
afterAll(() => {
  for (const f of fixtures) f.cleanup();
});
const tree = (files: Record<string, string>): Fixture => {
  const fx = fixture(files);
  fixtures.push(fx);
  return fx;
};
const goFiles = (files: Record<string, string>) =>
  Object.keys(files)
    .filter((p) => p.endsWith(".go"))
    .sort();

async function analyze(f: GoFixture | Record<string, string>, opts: object = {}) {
  const files = ("files" in f ? f.files : f) as Record<string, string>;
  const fx = tree(files);
  const analyzer = await createGoAnalyzer(options(opts));
  const graph = await analyzer.analyze({ repo: fx.repo(), files: goFiles(files) });
  return { fx, graph };
}
const edge = (e: GraphEdge): string =>
  `${e.from}:${e.line ?? 0} ${e.kind} ${e.resolution} ${e.specifier}${e.to ? ` -> ${e.to}` : ""}`;
const edgesFrom = (g: DependencyGraph, from: string): string[] =>
  g.edges.filter((e) => e.from === from).map(edge);
const diagnostics = (g: DependencyGraph): string[] =>
  g.diagnostics.map((d) => `${d.kind} ${d.path ?? ""}${d.line ? `:${d.line}` : ""}`);

// ---------------------------------------------------------------------------------------------
// Pure facts
// ---------------------------------------------------------------------------------------------

describe("build constraints (go/build)", () => {
  const m = (tag: string, p = LINUX) => matchTag(tag, p, 27);
  test("tags: OS, arch, gc, unix, cgo, release tags and OS aliases", () => {
    expect([m("linux"), m("amd64"), m("gc"), m("unix"), m("cgo"), m("windows")]).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
    expect([m("go1.1"), m("go1.27"), m("go1.28"), m("integration")]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    const android = { ...LINUX, goos: "android", goarch: "arm64" };
    expect([m("linux", android), m("android", android), m("unix", android)]).toEqual([
      true,
      true,
      true,
    ]);
    expect(m("unix", { ...LINUX, goos: "windows" })).toBe(false);
    expect(m("integration", { ...LINUX, tags: ["integration"] })).toBe(true);
    expect(m("boringcrypto", { ...LINUX, tags: ["goexperiment.boringcrypto"] })).toBe(true);
  });

  test("file names: _GOOS, _GOARCH, _GOOS_GOARCH, _test, and names that only look like one", () => {
    const ok = (name: string) => goodOSArchFile(name, LINUX, 27);
    expect(ok("db_linux.go")).toBe(true);
    expect(ok("db_windows.go")).toBe(false);
    expect(ok("db_windows_test.go")).toBe(false);
    expect(ok("db_linux_arm64.go")).toBe(false);
    expect(ok("db_linux_amd64_test.go")).toBe(true);
    expect(ok("linux.go")).toBe(true); // no underscore: not a constraint
    expect(ok("db_unix.go")).toBe(true); // `unix` is a tag, never a file name constraint
    expect(ok("x_android.go")).toBe(false);
    expect(goodOSArchFile("x_linux.go", { ...LINUX, goos: "android" }, 27)).toBe(true);
  });

  test("//go:build expressions: precedence, parentheses, negation and errors", () => {
    const ok = (expr: string, tags: string[] = []) =>
      headerMatches({ goBuild: expr, plusBuild: [] }, (t) => matchTag(t, { ...LINUX, tags }, 27));
    expect(ok("linux && amd64")).toBe(true);
    expect(ok("linux && !amd64 || integration")).toBe(false);
    expect(ok("linux && !amd64 || integration", ["integration"])).toBe(true);
    expect(ok("!(windows || darwin)")).toBe(true);
    expect(ok("ignore")).toBe(false);
    expect(() => parseGoBuildExpr("linux &&")).toThrow("unexpected end");
    expect(() => parseGoBuildExpr("!!linux")).toThrow("double negation");
    expect(() => parseGoBuildExpr("(linux")).toThrow("missing close paren");
    expect(() => parseGoBuildExpr("linux & amd64")).toThrow();
    expect(() => parseGoBuildExpr(Array(1200).fill("a").join(" || "))).toThrow("too large");
  });

  test("// +build: space is OR, comma is AND, lines are ANDed, invalid terms never match", () => {
    const ok = (lines: string[]) =>
      headerMatches({ plusBuild: lines }, (t) => matchTag(t, LINUX, 27));
    expect(ok(["linux darwin"])).toBe(true);
    expect(ok(["linux,!amd64 windows"])).toBe(false);
    expect(ok(["linux", "amd64"])).toBe(true);
    expect(ok(["linux", "!amd64"])).toBe(false);
    expect(ok(["!!linux"])).toBe(false);
    expect(parsePlusBuildExpr("a,b c")).toEqual({
      op: "or",
      x: { op: "and", x: { op: "tag", tag: "a" }, y: { op: "tag", tag: "b" } },
      y: { op: "tag", tag: "c" },
    });
  });

  test("the file header: //go:build before the package clause; +build only above a blank line", () => {
    expect(parseFileHeader("//go:build linux\n\npackage x\n")).toEqual({
      goBuild: "linux",
      plusBuild: [],
    });
    expect(parseFileHeader("// +build linux\n\npackage x\n").plusBuild).toEqual(["linux"]);
    // A +build line directly above the package clause is part of the package doc, not a constraint.
    expect(parseFileHeader("// +build linux\npackage x\n").plusBuild).toEqual([]);
    // After the package clause, nothing counts.
    expect(parseFileHeader("package x\n\n//go:build linux\n")).toEqual({ plusBuild: [] });
    // As in go/build: a //go:build line still counts after a /* */ comment line.
    expect(parseFileHeader("/* c */\n//go:build linux\npackage x\n")).toEqual({
      goBuild: "linux",
      plusBuild: [],
    });
    expect(parseFileHeader("//go:buildlinux\n\npackage x\n")).toEqual({ plusBuild: [] });
    expect(() => parseFileHeader("//go:build a\n//go:build b\n\npackage x\n")).toThrow(
      "multiple //go:build",
    );
  });
});

describe("import paths and string literals", () => {
  test("module-mode import path validity (golang.org/x/mod/module.CheckImportPath)", () => {
    for (const ok of ["fmt", "net/http", "github.com/a/b", "example.com/x_y/v2", "a/b+c", "C"])
      expect(importPathProblem(ok)).toBeUndefined();
    for (const bad of [
      "",
      "./x",
      "../x",
      "/abs",
      "a//b",
      "a/",
      "a/../b",
      "a/./b",
      "a/b.",
      "with space",
      "semi;colon",
      "a/con",
      "a/NUL.txt",
      "x".repeat(1100),
    ])
      expect(importPathProblem(bad)).toBeDefined();
  });

  test("interpreted and raw literals decode as Go does; malformed escapes are refused", () => {
    expect(decodeStringLiteral('"fmt"')).toBe("fmt");
    expect(decodeStringLiteral('"\\x66mt"')).toBe("fmt");
    expect(decodeStringLiteral('"\\146mt"')).toBe("fmt");
    expect(decodeStringLiteral('"\\u0066mt"')).toBe("fmt");
    expect(decodeStringLiteral("`net/http`")).toBe("net/http");
    expect(decodeStringLiteral("`a\r\nb`")).toBe("a\nb");
    expect(decodeStringLiteral('"bad\\q"')).toBeUndefined();
    expect(decodeStringLiteral('"\\xff"')).toBeUndefined();
    expect(decodeStringLiteral('"\\ud800"')).toBeUndefined();
    expect(decodeStringLiteral("'fmt'")).toBeUndefined();
  });

  test("internal visibility: the directory above the last internal element", () => {
    expect(internalParent("example.com/a/internal/b")).toBe("example.com/a");
    expect(internalParent("example.com/a/internal/b/internal/c")).toBe("example.com/a/internal/b");
    expect(internalParent("example.com/a/internal")).toBe("example.com/a");
    expect(internalParent("internal/x")).toBe("");
    expect(internalParent("example.com/internals/x")).toBeUndefined();
  });

  test("the standard library list is generated, and a dotless path is not assumed standard", () => {
    for (const p of ["fmt", "net/http", "unsafe", "embed", "syscall/js", "database/sql"])
      expect(GO_STDLIB.has(p)).toBe(true);
    for (const p of ["internal/abi", "vendor/golang.org/x/net/dns/dnsmessage", "cmd/go", "notstd"])
      expect(GO_STDLIB.has(p)).toBe(false);
  });
});

describe("go.mod, go.work and modules.txt", () => {
  test("go.mod: comments, quoted paths, blocks, every replace form", () => {
    const mod = parseGoMod(
      [
        "// header",
        'module "example.com/app" // trailing',
        "go 1.22.3",
        "toolchain go1.27.5",
        "require example.com/a v1.0.0",
        "require (",
        "\texample.com/b v2.0.0+incompatible // indirect",
        '\t"example.com/c" v0.1.0',
        ")",
        "replace example.com/a => ../a",
        "replace (",
        "\texample.com/b v2.0.0+incompatible => example.com/fork v2.1.0",
        "\t`example.com/c` v0.1.0 => ./c",
        ")",
        "exclude example.com/z v0.0.1",
        "retract [v1.0.0, v1.0.5]",
        "godebug default=go1.21",
        "tool example.com/t",
      ].join("\n"),
    );
    expect(mod.module).toBe("example.com/app");
    expect(mod.go).toBe("1.22.3");
    expect([...mod.requires]).toEqual([
      ["example.com/a", "v1.0.0"],
      ["example.com/b", "v2.0.0+incompatible"],
      ["example.com/c", "v0.1.0"],
    ]);
    expect(
      mod.replaces.map((r) => [r.path, r.version, r.target, r.targetVersion, r.local]),
    ).toEqual([
      ["example.com/a", undefined, "../a", undefined, true],
      ["example.com/b", "v2.0.0+incompatible", "example.com/fork", "v2.1.0", false],
      ["example.com/c", "v0.1.0", "./c", undefined, true],
    ]);
    expect(mod.unknown).toEqual([]);
  });

  test("go.mod: malformed input is an error with its line, unknown directives are listed", () => {
    expect(() => parseGoMod("module a\nrequire (\n\tx v1\n")).toThrow("unclosed require block");
    expect(() => parseGoMod('module "a\n')).toThrow("unterminated");
    expect(() => parseGoMod("module a b\n")).toThrow("usage: module");
    expect(() => parseGoMod("module a\nreplace x => y\n")).toThrow("must be a directory path");
    expect(() => parseGoMod("module a\nreplace x => ./y v1\n")).toThrow("cannot have a version");
    expect(() => parseGoMod("module a\ngo banana\n")).toThrow("usage: go");
    expect(() => parseGoMod("module ../a\n")).toThrow("invalid module path");
    try {
      parseGoMod("module a\n\nrequire x\n");
    } catch (error) {
      expect((error as { line: number }).line).toBe(3);
    }
    expect(parseGoMod("module a\nfuture x y\n").unknown).toEqual(["future"]);
  });

  test("go.work and modules.txt", () => {
    const work = parseGoWork("go 1.22\nuse (\n\t./a // A\n\t../b\n)\nuse ./c\nreplace x => ./y\n");
    expect([work.go, work.uses, work.replaces.map((r) => r.target)]).toEqual([
      "1.22",
      ["./a", "../b", "./c"],
      ["./y"],
    ]);
    const txt = parseModulesTxt(
      "# github.com/a/b v1.0.0\n## explicit; go 1.20\ngithub.com/a/b\ngithub.com/a/b/c\n# github.com/x/y v0.1.0 => ../y\n## explicit\n",
    );
    expect(txt.map((m) => [m.path, m.version, m.explicit, m.packages])).toEqual([
      ["github.com/a/b", "v1.0.0", true, ["github.com/a/b", "github.com/a/b/c"]],
      ["github.com/x/y", "v0.1.0", true, []],
    ]);
    expect(() => parseModulesTxt("orphan/pkg\n")).toThrow("package before any module");
  });
});

// ---------------------------------------------------------------------------------------------
// The analyzer
// ---------------------------------------------------------------------------------------------

describe("Go analyzer: one module", async () => {
  const { graph } = await analyze(SINGLE);

  test("every import form resolves: std, required external, local package, alias/dot/blank/raw/escaped", () => {
    expect(edgesFrom(graph, "cmd/api/main.go")).toEqual([
      "cmd/api/main.go:4 runtime external fmt",
      "cmd/api/main.go:7 runtime external net/http",
      "cmd/api/main.go:9 runtime resolved example.com/app/internal/transport -> internal/transport/http.go",
      "cmd/api/main.go:10 runtime external github.com/lib/pq",
    ]);
    expect(edgesFrom(graph, "internal/application/service.go")).toEqual([
      "internal/application/service.go:4 runtime external context",
      "internal/application/service.go:5 runtime external strings",
      "internal/application/service.go:7 runtime resolved example.com/app/internal/domain -> internal/domain/model.go",
      "internal/application/service.go:7 runtime resolved example.com/app/internal/domain -> internal/domain/rules.go",
    ]);
    expect(edgesFrom(graph, "internal/infrastructure/raw.go")).toEqual([
      "internal/infrastructure/raw.go:4 runtime resolved example.com/app/internal/domain -> internal/domain/model.go",
      "internal/infrastructure/raw.go:4 runtime resolved example.com/app/internal/domain -> internal/domain/rules.go",
      "internal/infrastructure/raw.go:5 runtime external errors",
    ]);
  });

  test("a package import reaches every non-test file; an external test also reaches the package's own test files", () => {
    expect(edgesFrom(graph, "internal/domain/model_test.go")).toEqual([
      "internal/domain/model_test.go:3 test external testing",
    ]);
    expect(edgesFrom(graph, "internal/domain/model_ext_test.go")).toEqual([
      "internal/domain/model_ext_test.go:4 test external testing",
      "internal/domain/model_ext_test.go:6 test resolved example.com/app/internal/domain -> internal/domain/export_test.go",
      "internal/domain/model_ext_test.go:6 test resolved example.com/app/internal/domain -> internal/domain/model.go",
      "internal/domain/model_ext_test.go:6 test resolved example.com/app/internal/domain -> internal/domain/model_test.go",
      "internal/domain/model_ext_test.go:6 test resolved example.com/app/internal/domain -> internal/domain/rules.go",
    ]);
  });

  test("files no profile builds contribute no edges and say so; never-built files are silent", () => {
    for (const f of [
      "db_windows.go",
      "tagged.go",
      "legacy.go",
      "native.go",
      "docs.go",
      "_scratch.go",
    ])
      expect(edgesFrom(graph, `internal/infrastructure/${f}`)).toEqual([]);
    expect(diagnostics(graph).filter((d) => d.includes("infrastructure"))).toEqual([
      "unsupported-syntax internal/infrastructure/db_windows.go",
      "unsupported-syntax internal/infrastructure/legacy.go",
      "unsupported-syntax internal/infrastructure/native.go",
      "unsupported-syntax internal/infrastructure/tagged.go",
    ]);
  });

  test("a missing internal package, a dotless non-std path and an unrequired module are unresolved", () => {
    expect(graph.edges.filter((e) => e.from.startsWith("internal/missing/")).map(edge)).toEqual([
      "internal/missing/nodot.go:3 runtime unresolved notstd/pkg",
      "internal/missing/unrequired.go:3 runtime unresolved github.com/other/thing",
      "internal/missing/use.go:3 runtime unresolved example.com/app/internal/absent",
    ]);
  });

  test("go.mod is listed as metadata with its digestable path; the analyzer names its profiles", () => {
    expect(graph.files.find((f) => f.path === "go.mod")).toEqual({
      path: "go.mod",
      analyzer: "go",
      language: "go-mod",
      parsed: true,
    });
    expect(graph.analyzers[0]?.status).toBe("complete");
    expect(graph.analyzers[0]?.version).toContain("profiles linux/amd64");
  });

  test("more profiles build more files, and no edge links files of mutually exclusive profiles", async () => {
    const two = await analyze(SINGLE, {
      profiles: [
        { goos: "linux", goarch: "amd64" },
        { goos: "windows", goarch: "amd64", cgo: true, tags: ["integration"] },
      ],
    });
    expect(edgesFrom(two.graph, "internal/infrastructure/db_windows.go")).toEqual([
      "internal/infrastructure/db_windows.go:3 runtime unresolved golang.org/x/sys/windows",
    ]);
    expect(edgesFrom(two.graph, "internal/infrastructure/native.go")).toEqual([
      "internal/infrastructure/native.go:4 runtime external C",
    ]);
    // tagged.go needs integration && !windows: no declared profile satisfies both.
    expect(edgesFrom(two.graph, "internal/infrastructure/tagged.go")).toEqual([]);

    const exclusive = await analyze(
      {
        "go.mod": "module example.com/x\n\ngo 1.22\n",
        "a/a.go": "package a\n",
        "a/a_linux.go": 'package a\n\nimport "example.com/x/b"\n\nvar _ = b.B\n',
        "b/b.go": "package b\n\nconst B = 1\n",
        "b/b_windows.go": 'package b\n\nimport "example.com/x/a"\n\nvar _ = a.A\n',
      },
      {
        profiles: [
          { goos: "linux", goarch: "amd64" },
          { goos: "windows", goarch: "amd64" },
        ],
      },
    );
    expect(exclusive.graph.edges.map(edge)).toEqual([
      "a/a_linux.go:3 runtime resolved example.com/x/b -> b/b.go",
      "b/b_windows.go:3 runtime resolved example.com/x/a -> a/a.go",
    ]);
  });

  test("the graph is deterministic", async () => {
    const again = await analyze(SINGLE);
    expect(JSON.stringify(again.graph)).toBe(JSON.stringify(graph));
  });
});

describe("Go analyzer: modules, workspaces, replacements and vendoring", () => {
  test("go.work: workspace modules see each other, workspace replace wins, internal visibility is reported", async () => {
    const { graph } = await analyze(WORKSPACE);
    expect(edgesFrom(graph, "services/api/main.go")).toEqual([
      "services/api/main.go:4 runtime resolved example.com/api/handlers -> services/api/handlers/leak.go",
      "services/api/main.go:4 runtime resolved example.com/api/handlers -> services/api/handlers/serve.go",
      "services/api/main.go:5 runtime resolved example.com/kit/log -> third_party/kit/log/log.go",
      "services/api/main.go:6 runtime resolved example.com/shared/model -> libs/shared/model/user.go",
    ]);
    expect(edgesFrom(graph, "services/api/handlers/leak.go")).toEqual([
      "services/api/handlers/leak.go:3 runtime resolved example.com/shared/internal/secret -> libs/shared/internal/secret/key.go",
    ]);
    // The nested `tools` module (example.com/api/tools) is not in go.work and requires nothing.
    expect(edgesFrom(graph, "tools/gen/gen.go")).toEqual([
      "tools/gen/gen.go:3 runtime unresolved example.com/api/handlers",
    ]);
    expect(graph.edges.filter((e) => e.relation === "package-dependency").map(edge)).toEqual([
      "go.work:8 runtime resolved example.com/kit -> third_party/kit/go.mod",
      "services/api/go.mod:0 runtime resolved example.com/shared -> libs/shared/go.mod",
    ]);
    expect(diagnostics(graph)).toEqual([
      "unsupported-syntax services/api/handlers/leak.go:3",
      "unresolved tools/gen/gen.go:3",
      "unresolved tools/go.mod",
      "unresolved vendored-kit/go.mod",
    ]);
  });

  test("goWork off: each module stands alone, and its own replace applies", async () => {
    const { graph } = await analyze(WORKSPACE, { goWork: "off" });
    expect(edgesFrom(graph, "services/api/main.go")).toEqual([
      "services/api/main.go:4 runtime resolved example.com/api/handlers -> services/api/handlers/leak.go",
      "services/api/main.go:4 runtime resolved example.com/api/handlers -> services/api/handlers/serve.go",
      "services/api/main.go:5 runtime resolved example.com/kit/log -> vendored-kit/log/log.go",
      "services/api/main.go:6 runtime external example.com/shared/model",
    ]);
    expect(graph.files.some((f) => f.path === "go.work")).toBe(false);
  });

  test("local and remote replace, nested module boundaries, vendor mode", async () => {
    const { graph } = await analyze(REPLACE);
    expect(edgesFrom(graph, "app/main.go")).toEqual([
      "app/main.go:4 runtime unresolved example.com/app/nested/inner",
      "app/main.go:5 runtime resolved example.com/lib/util -> lib/util/util.go",
      "app/main.go:6 runtime external example.com/remote/api",
    ]);
    expect(edgesFrom(graph, "vend/main.go")).toEqual([
      "vend/main.go:4 runtime external github.com/acme/widget",
      "vend/main.go:5 runtime unresolved github.com/acme/widget/sub",
    ]);
    expect(edgesFrom(graph, "vend/vendor/github.com/acme/widget/widget.go")).toEqual([]);
    expect(graph.files.find((f) => f.path === "vend/vendor/modules.txt")?.language).toBe(
      "go-vendor",
    );
  });

  test("version-qualified replace applies only to the required version; outside replacements are unsupported", async () => {
    const files = {
      "go.mod":
        "module example.com/m\n\ngo 1.22\n\nrequire (\n\texample.com/a v1.0.0\n\texample.com/b v1.0.0\n)\n\nreplace example.com/a v0.9.0 => ./a\nreplace example.com/b => ../../outside\n",
      "a/go.mod": "module example.com/a\n",
      "a/p/p.go": "package p\n",
      "main.go":
        'package main\n\nimport (\n\t"example.com/a/p"\n\t"example.com/b/q"\n)\n\nvar _, _ = p.X, q.Y\n',
    };
    const { graph } = await analyze(files);
    expect(edgesFrom(graph, "main.go")).toEqual([
      "main.go:4 runtime external example.com/a/p",
      "main.go:5 runtime unsupported example.com/b/q",
    ]);
    expect(edgesFrom(graph, "go.mod")).toEqual(["go.mod:11 runtime unsupported example.com/b"]);
  });

  test("inconsistent vendoring and a replacement whose go.mod names another module are reported", async () => {
    const { graph } = await analyze({
      "go.mod":
        "module example.com/v\n\ngo 1.22\n\nrequire (\n\tgithub.com/a/b v1.0.0\n\texample.com/r v1.0.0\n)\n\nreplace example.com/r => ./r\n",
      "vendor/modules.txt": "# github.com/a/b v0.9.0\n## explicit\ngithub.com/a/b\n",
      "r/go.mod": "module example.com/not-r\n",
      "main.go": 'package main\n\nimport "github.com/a/b"\n\nvar _ = b.X\n',
    });
    const messages = graph.diagnostics.map((d) => d.message);
    expect(messages.some((m) => m.startsWith("inconsistent vendoring"))).toBe(true);
    expect(messages.some((m) => m.includes("declares module example.com/not-r"))).toBe(true);
  });
});

describe("Go analyzer: what it cannot know is never a silent pass", () => {
  test("syntax errors, invalid constraints, malformed go.mod and invalid import paths", async () => {
    const { graph } = await analyze(BROKEN);
    expect(graph.analyzers[0]?.status).toBe("partial");
    expect(graph.files.filter((f) => !f.parsed).map((f) => f.path)).toEqual([
      "bad/constraint.go",
      "bad/syntax.go",
      "bad/twice.go",
      "go.mod",
    ]);
    expect(edgesFrom(graph, "bad/paths.go")).toEqual([
      "bad/paths.go:4 runtime unsupported ../escape",
      "bad/paths.go:5 runtime unsupported a//b",
      'bad/paths.go:6 runtime unsupported "bad\\qescape"',
      "bad/paths.go:7 runtime unsupported with space/x",
    ]);
    expect(diagnostics(graph)).toEqual([
      "parse-error go.mod:5",
      "parse-error bad/constraint.go",
      "unsupported-syntax bad/paths.go:4",
      "unsupported-syntax bad/paths.go:5",
      "unsupported-syntax bad/paths.go:6",
      "unsupported-syntax bad/paths.go:7",
      "parse-error bad/syntax.go",
      "parse-error bad/twice.go",
    ]);
  });

  test("no go.mod: GOPATH mode is unsupported; standard library imports still resolve", async () => {
    const { graph } = await analyze({
      "src/main.go": 'package main\n\nimport (\n\t"fmt"\n\t"example.com/x"\n)\n',
    });
    expect(edgesFrom(graph, "src/main.go")).toEqual([
      "src/main.go:4 runtime external fmt",
      "src/main.go:5 runtime unsupported example.com/x",
    ]);
    expect(diagnostics(graph)).toEqual(["unresolved src/main.go"]);
    expect(graph.analyzers[0]?.status).toBe("partial");
  });

  test("symlinked Go files and adversarial import strings are reported, never followed", async () => {
    const fx = tree({
      "go.mod": "module example.com/s\n\ngo 1.22\n",
      "real/r.go": "package real\n",
      "p/p.go": `package p\n\nimport (\n\t"example.com/s/real"\n\t"${"a/".repeat(600)}b"\n\t"\\x00"\n)\n`,
    });
    fx.link("real/linked.go", join(fx.root, "real/r.go"));
    fx.link("p/escape.go", "/etc/hosts");
    const analyzer = await createGoAnalyzer(options());
    const graph = await analyzer.analyze({ repo: fx.repo(), files: ["p/p.go", "real/r.go"] });
    expect(graph.edges.filter((e) => e.resolution === "resolved").map((e) => e.to)).toEqual([
      "real/r.go",
    ]);
    expect(graph.edges.map((e) => e.resolution)).toEqual([
      "resolved",
      "unsupported",
      "unsupported",
    ]);
    expect(graph.edges.every((e) => e.specifier.length <= 512)).toBe(true);
    const messages = graph.diagnostics.map((d) => `${d.path} ${d.message}`);
    expect(messages.filter((m) => m.includes("symlinked"))).toEqual([
      "p/p.go symlinked Go files in p are part of the package but not analyzed: escape.go",
      "p/p.go imported package example.com/s/real has symlinked Go files that are not analyzed: linked.go",
      "real/r.go symlinked Go files in real are part of the package but not analyzed: linked.go",
    ]);
  });

  test("a missing grammar makes the analyzer unavailable", async () => {
    const analyzer = await createGoAnalyzer(options({ grammar: "no/such.wasm" }));
    const fx = tree({ "go.mod": "module example.com/g\n", "a.go": "package a\n" });
    await expect(analyzer.analyze({ repo: fx.repo(), files: ["a.go"] })).rejects.toBeInstanceOf(
      AnalyzerUnavailable,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// The engines on Go facts
// ---------------------------------------------------------------------------------------------

const CLEAN_ARCHITECTURE = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { go: {} },
  domains: [
    {
      id: "cmd",
      root: "cmd",
      description: "Composition root.",
      mayImport: ["transport", "application", "domain", "infrastructure"],
    },
    {
      id: "transport",
      root: "internal/transport",
      description: "HTTP adapters.",
      mayImport: ["application"],
    },
    {
      id: "application",
      root: "internal/application",
      description: "Use cases.",
      mayImport: ["domain"],
    },
    { id: "domain", root: "internal/domain", description: "Pure model; depends on nothing." },
    {
      id: "infrastructure",
      root: "internal/infrastructure",
      description: "Adapters to the outside.",
      mayImport: ["domain"],
    },
    { id: "missing", root: "internal/missing", description: "Deliberately broken imports." },
  ],
  coverage: {
    acknowledged: [
      { glob: "internal/missing/**", reason: "fixture of unresolvable imports" },
      { glob: "internal/infrastructure/*_windows.go", reason: "built only for windows" },
      { glob: "internal/infrastructure/legacy.go", reason: "a //go:build ignore generator" },
      { glob: "internal/infrastructure/native.go", reason: "cgo is off in the declared profile" },
      { glob: "internal/infrastructure/tagged.go", reason: "integration tag" },
    ],
  },
  rules: [
    { id: "deps", type: "domain-dependencies", severity: "error" },
    { id: "cycles", type: "cycles", severity: "error" },
    {
      id: "no-sql-in-core",
      type: "restricted-dependency",
      severity: "error",
      from: ["internal/domain/**", "internal/application/**"],
      packages: ["database/sql", "github.com/lib/pq"],
    },
  ],
};

async function architecture(
  files: Record<string, string>,
  policy: object = CLEAN_ARCHITECTURE,
  mode: "validate" | "check" | "plan" = "validate",
  staged: StagedChange[] = [],
): Promise<Report> {
  const fx = tree({ ...files, "comforge.architecture.json": JSON.stringify(policy) });
  return runArchitecture({
    repo: fx.repo({ staged, git: false }),
    loaded: parseArchitecturePolicy(JSON.stringify(policy), "comforge.architecture.json"),
    mode,
  });
}
const lines = (r: Report): string[] =>
  r.findings.map((f) => `${f.severity} ${f.rule} ${f.path ?? ""}${f.line ? `:${f.line}` : ""}`);

describe("architecture policy on Go", () => {
  test("a clean architecture passes with complete coverage", async () => {
    const r = await architecture(SINGLE.files);
    expect(lines(r)).toEqual([]);
    expect([r.outcome, exitStatus(r)]).toEqual(["pass", 0]);
    expect(r.coverage?.map((c) => [c.analyzer, c.status, c.files, c.failed])).toEqual([
      ["go", "complete", 21, 0],
    ]);
  });

  test("a forbidden domain → infrastructure import fails once per import, however many files the package has", async () => {
    const r = await architecture({
      ...SINGLE.files,
      "internal/domain/leak.go":
        'package domain\n\nimport "example.com/app/internal/infrastructure"\n\nvar _ = infrastructure.X\n',
      "internal/application/sql.go":
        'package application\n\nimport "database/sql"\n\nvar _ = sql.ErrNoRows\n',
    });
    expect(lines(r)).toEqual([
      "error cycles internal/domain/leak.go",
      "error deps internal/domain/leak.go:3",
      "error no-sql-in-core internal/application/sql.go:3",
    ]);
    expect(r.findings[1]?.message).toContain(
      'imports "internal/infrastructure/db.go" and 2 other files of the same package',
    );
    expect([r.outcome, exitStatus(r)]).toEqual(["fail", 1]);
  });

  test("an exception may name the Go import path, covering every file of the package", async () => {
    const policy = {
      ...CLEAN_ARCHITECTURE,
      rules: [
        {
          id: "deps",
          type: "domain-dependencies",
          severity: "error",
          exceptions: [
            {
              fromDomain: "domain",
              toFile: "example.com/app/internal/infrastructure",
              reason: "temporary, tracked in an issue",
            },
          ],
        },
      ],
    };
    const r = await architecture(
      {
        ...SINGLE.files,
        "internal/domain/leak.go":
          'package domain\n\nimport "example.com/app/internal/infrastructure"\n\nvar _ = infrastructure.X\n',
      },
      policy,
    );
    expect(lines(r)).toEqual([]);
  });

  test("plan counts each Go import once per domain pair", async () => {
    const r = await architecture(SINGLE.files, CLEAN_ARCHITECTURE, "plan");
    const matrix = (r.plan as { matrix: Record<string, Record<string, number>> }).matrix;
    expect(matrix.application?.domain).toBe(1);
    expect(matrix.infrastructure?.domain).toBe(2);
    expect(matrix.cmd?.transport).toBe(1);
  });

  test("Go package patterns never match Node built-ins, and vice versa", () => {
    expect(matchesSpecifier("os", "os", "go")).toBe(true);
    expect(matchesSpecifier("os/exec", "os", "go")).toBe(true);
    expect(matchesSpecifier("os", "node:os", "go")).toBe(false);
    expect(matchesSpecifier("github.com/lib/pq", "github.com/lib", "go")).toBe(true);
    expect(matchesSpecifier("github.com/lib/pqx", "github.com/lib/pq", "go")).toBe(false);
    expect(matchesSpecifier("node:os", "os")).toBe(true);
  });

  test("an unavailable Go analyzer is incomplete (exit 4), never a pass", async () => {
    const r = await architecture(SINGLE.files, {
      ...CLEAN_ARCHITECTURE,
      analyzers: { go: { grammar: "no/such.wasm" } },
    });
    expect([r.outcome, exitStatus(r)]).toEqual(["incomplete", 4]);
    expect(r.reasons[0]).toMatch(/^analyzer go is unavailable: the Go grammar no\/such.wasm/);
  });

  test("parse failures and unresolved imports follow the policy's coverage actions", async () => {
    const strict = {
      ...CLEAN_ARCHITECTURE,
      coverage: { unresolved: "incomplete", unsupported: "incomplete" },
    };
    const r = await architecture(SINGLE.files, strict);
    expect([r.outcome, exitStatus(r)]).toEqual(["incomplete", 4]);
    expect(r.reasons).toEqual(["3 unresolved imports", "7 unsupported syntax"]);
    const broken = await architecture(BROKEN.files, {
      ...CLEAN_ARCHITECTURE,
      domains: [{ id: "all", root: "bad", description: "Everything." }],
      coverage: {},
    });
    expect([broken.outcome, exitStatus(broken)]).toEqual(["incomplete", 4]);
    expect(broken.reasons[0]).toBe("4 parse failures");
  });

  test("check: a staged go.mod, go.work, go.sum or modules.txt is relevant; other files are not", async () => {
    for (const path of ["go.mod", "go.sum", "sub/go.work", "go.work.sum", "x/vendor/modules.txt"]) {
      const r = await architecture(SINGLE.files, CLEAN_ARCHITECTURE, "check", [
        { path, status: "M" },
      ]);
      expect([path, r.outcome]).toEqual([path, "pass"]);
    }
    const skipped = await architecture(SINGLE.files, CLEAN_ARCHITECTURE, "check", [
      { path: "README.md", status: "M" },
    ]);
    expect(skipped.outcome).toBe("skipped");
    const renamed = await architecture(SINGLE.files, CLEAN_ARCHITECTURE, "check", [
      { path: "docs/old.go", status: "R", renamedFrom: "internal/domain/gone.go" },
    ]);
    expect(renamed.outcome).toBe("pass");
  });

  test("an exported Go graph round-trips: trusted and fresh it is authoritative; a changed go.mod makes it stale", async () => {
    const policy = {
      ...CLEAN_ARCHITECTURE,
      graphImport: {
        trustedProducers: [{ producer: "@comforge/validation", reason: "exported by CI" }],
      },
    };
    const fx = tree({ ...SINGLE.files, "comforge.architecture.json": JSON.stringify(policy) });
    const loaded = parseArchitecturePolicy(JSON.stringify(policy), "comforge.architecture.json");
    const graph = await exportArchitectureGraph(fx.repo({ git: false }), loaded);
    const again = await exportArchitectureGraph(fx.repo({ git: false }), loaded);
    expect(JSON.stringify(again)).toBe(JSON.stringify(graph));
    expect(graph.files.every((f) => f.sha256 !== undefined)).toBe(true);
    const supplied = await runArchitecture({
      repo: fx.repo({ git: false }),
      loaded,
      mode: "validate",
      graph,
    });
    expect([supplied.outcome, supplied.reasons]).toEqual(["pass", []]);
    writeFileSync(
      join(fx.root, "go.mod"),
      `${SINGLE.files["go.mod"]}\nrequire example.com/z v1.0.0\n`,
    );
    const stale = await runArchitecture({
      repo: fx.repo({ git: false }),
      loaded,
      mode: "validate",
      graph,
    });
    expect(stale.outcome).toBe("incomplete");
    expect(stale.reasons.join("\n")).toContain("differ from the working tree");
    expect(stale.reasons.join("\n")).toContain("go.mod");
    // Recorded for the evidence report: the digest of the canonical exported graph.
    const digest = createHash("sha256").update(JSON.stringify(graph)).digest("hex");
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("hygiene policy on Go", () => {
  test("import-restriction reports one finding per import, by target or by specifier", async () => {
    const policy = {
      schema: "comforge-hygiene-policy/v1",
      analyzers: { go: {} },
      coverage: { unresolved: "ignore", unsupported: "ignore" },
      rules: [
        {
          id: "no-infra-from-transport",
          type: "import-restriction",
          severity: "error",
          from: ["internal/transport/**"],
          targets: ["internal/infrastructure/**"],
        },
        {
          id: "no-pq",
          type: "import-restriction",
          severity: "error",
          from: ["**/*.go"],
          specifier: { regex: "^github\\.com/lib/pq$" },
        },
      ],
    };
    const files = {
      ...SINGLE.files,
      "internal/transport/bad.go":
        'package transport\n\nimport "example.com/app/internal/infrastructure"\n\nvar _ = infrastructure.X\n',
      "comforge.hygiene.json": JSON.stringify(policy),
    };
    const fx = tree(files);
    const r = await runHygiene({
      repo: fx.repo({ git: false }),
      loaded: parseHygienePolicy(JSON.stringify(policy), "comforge.hygiene.json"),
      mode: "validate",
    });
    expect(lines(r)).toEqual([
      "error no-infra-from-transport internal/transport/bad.go:3",
      "error no-pq cmd/api/main.go:10",
    ]);
  });
});

describe("the Go clean-architecture reference (examples/go-clean-architecture)", () => {
  const EXAMPLE = join(import.meta.dir, "../../../examples/go-clean-architecture");
  const read = (rel: string) => readFileSync(join(EXAMPLE, rel), "utf8");
  const sources = (): Record<string, string> => {
    const out: Record<string, string> = {};
    const walk = (rel: string): void => {
      for (const e of readdirSync(join(EXAMPLE, rel), { withFileTypes: true })) {
        const p = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(p);
        else if (p.endsWith(".go") || p === "go.mod") out[p] = read(p);
      }
    };
    walk("");
    return out;
  };
  const policy = JSON.parse(read("comforge.architecture.json"));

  test("passes as committed, with complete Go coverage", async () => {
    const r = await architecture(sources(), policy);
    expect([r.outcome, lines(r)]).toEqual(["pass", []]);
    expect(r.coverage?.map((c) => [c.analyzer, c.status, c.files, c.parsed])).toEqual([
      ["go", "complete", 7, 7],
    ]);
  });

  test("the README's forbidden dependency fails with the three findings it shows", async () => {
    const audit = /```go \[internal\/domain\/audit\.go\]\n([\s\S]*?)```/.exec(
      read("README.md"),
    )?.[1];
    expect(audit).toBeDefined();
    const r = await architecture(
      { ...sources(), "internal/domain/audit.go": audit as string },
      policy,
    );
    expect([r.outcome, exitStatus(r)]).toEqual(["fail", 1]);
    expect(lines(r)).toEqual([
      "error cycles internal/domain/audit.go",
      "error layer-dependencies internal/domain/audit.go:6",
      "error sql-only-in-infrastructure internal/domain/audit.go:4",
    ]);
  });
});
