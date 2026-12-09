/**
 * Go symbol usage (issue #122, part C): the `symbol-usage` rule over the Go
 * analyzer's syntax-aware symbol facts. Positive and negative variants of the reported
 * policies — no `os.StartProcess` in the kernel, no `net.Dial`/`net.DialTimeout` in the host
 * parser — while `os.Stdin` and `net.ParseIP` stay allowed.
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  buildArchitectureGraph,
  exportArchitectureGraph,
  runArchitecture,
} from "../src/architecture.ts";
import { exitStatus, type Report } from "../src/contracts.ts";
import { linknameTarget, stdPackageName } from "../src/goSymbols.ts";
import type { DependencyGraph } from "../src/graph.ts";
import { parseGraph } from "../src/graph.ts";
import { PolicyError, parseArchitecturePolicy } from "../src/policy.ts";
import type { StagedChange } from "../src/repository.ts";
import { type Fixture, fixture } from "./fixtures.ts";

const fixtures: Fixture[] = [];
afterAll(() => {
  for (const f of fixtures) f.cleanup();
});

const GO_MOD = "module example.com/app\n\ngo 1.24\n";
const KERNEL_RULE = {
  id: "kernel-no-process",
  type: "symbol-usage",
  severity: "error",
  language: "go",
  from: ["kernel/**"],
  symbols: [{ package: "os", names: ["StartProcess"] }],
};
const HOST_RULE = {
  id: "hostparse-no-dial",
  type: "symbol-usage",
  severity: "error",
  language: "go",
  from: ["hostparse/**"],
  symbols: [{ package: "net", names: ["Dial", "DialTimeout"] }],
};
const policyWith = (rules: object[], over: object = {}) => ({
  schema: "comforge-architecture-policy/v1",
  analyzers: { go: {} },
  domains: [
    { id: "kernel", root: "kernel", description: "pure kernel" },
    { id: "hostparse", root: "hostparse", description: "host parsing" },
  ],
  rules,
  ...over,
});
const load = (policy: object) =>
  parseArchitecturePolicy(JSON.stringify(policy), "comforge.architecture.json");

async function run(
  files: Record<string, string>,
  rules: object[] = [KERNEL_RULE, HOST_RULE],
  options: { over?: object; staged?: StagedChange[]; graph?: DependencyGraph } = {},
): Promise<Report> {
  const fx = fixture({ "go.mod": GO_MOD, ...files });
  fixtures.push(fx);
  return runArchitecture({
    repo: fx.repo(options.staged ? { staged: options.staged } : {}),
    loaded: load(policyWith(rules, options.over)),
    mode: options.staged ? "check" : "validate",
    ...(options.graph && { graph: options.graph }),
  });
}
const found = (r: Report) =>
  r.findings
    .filter((f) => f.type === "symbol-usage")
    .map((f) => `${f.rule} ${f.path}:${f.line} ${f.code}`);
const kernel = (body: string, imports = 'import "os"') =>
  ({ "kernel/k.go": `package kernel\n\n${imports}\n\n${body}\n` }) as Record<string, string>;

describe("os.StartProcess is blocked in every syntactic form", () => {
  const cases: [string, Record<string, string>, string][] = [
    ["a direct call", kernel('func f() { os.StartProcess("x", nil, nil) }'), "5 call"],
    [
      "an aliased import",
      kernel('func f() { o.StartProcess("x", nil, nil) }', 'import o "os"'),
      "5 call",
    ],
    [
      "a grouped import",
      kernel(
        'func f() { os.StartProcess("x", nil, nil) }',
        'import (\n\t"fmt"\n\t"os"\n)\n\nvar _ = fmt.Sprint',
      ),
      "10 call",
    ],
    [
      "an escaped import path",
      kernel('func f() { os.StartProcess("x", nil, nil) }', 'import "\\x6fs"'),
      "5 call",
    ],
    [
      "a raw string import path",
      kernel('func f() { os.StartProcess("x", nil, nil) }', "import `os`"),
      "5 call",
    ],
    ["a parenthesized callee", kernel('func f() { (os.StartProcess)("x", nil, nil) }'), "5 call"],
    ["a function value", kernel("var start = os.StartProcess"), "5 reference"],
    ["an assignment", kernel("func f() { var g any; g = os.StartProcess; _ = g }"), "5 reference"],
    ["an argument", kernel("func f(h func(any)) { h(os.StartProcess) }"), "5 reference"],
    ["a dot import", kernel('func f() { StartProcess("x", nil, nil) }', 'import . "os"'), "5 call"],
    [
      "a use before a later shadowing declaration",
      kernel('func f() {\n\tos.StartProcess("x", nil, nil)\n\tos := 1\n\t_ = os\n}'),
      "6 call",
    ],
    [
      "the right-hand side of a shadowing :=",
      kernel("func f() {\n\tos := os.StartProcess\n\t_ = os\n}"),
      "6 reference",
    ],
    [
      "a //go:linkname directive",
      kernel(
        "//go:linkname start os.StartProcess\nfunc start()\n\nvar _ = os.Args",
        'import (\n\t"os"\n\t_ "unsafe"\n)',
      ),
      "8 reference",
    ],
  ];
  for (const [name, files, where] of cases)
    test(name, async () => {
      const r = await run(files);
      expect(found(r)).toEqual([`kernel-no-process kernel/k.go:${where}`]);
      expect([r.outcome, exitStatus(r)]).toEqual(["fail", 1]);
    });

  test("usages: [call] ignores a function value but still blocks the call", async () => {
    const rule = { ...KERNEL_RULE, usages: ["call"] };
    expect(found(await run(kernel("var start = os.StartProcess"), [rule]))).toEqual([]);
    expect(found(await run(kernel('func f() { os.StartProcess("x", nil, nil) }'), [rule]))).toEqual(
      ["kernel-no-process kernel/k.go:5 call"],
    );
  });

  test("repeated uses in one file are one finding at the first, with a count", async () => {
    const r = await run(
      kernel('func f() {\n\tos.StartProcess("a", nil, nil)\n\tos.StartProcess("b", nil, nil)\n}'),
    );
    expect(
      r.findings.filter((f) => f.type === "symbol-usage").map((f) => [f.line, f.message]),
    ).toEqual([
      [
        6,
        "calls os.StartProcess (and 1 more use in this file), which this policy forbids for kernel/**",
      ],
    ]);
  });
});

describe("legitimate uses pass", () => {
  const passing: [string, Record<string, string>][] = [
    [
      "os.Stdin and other members of os",
      kernel("var in, out = os.Stdin, os.Stdout\nvar _ = os.Getenv"),
    ],
    [
      "a parameter named os",
      kernel("func f(os struct{ StartProcess func() }) { os.StartProcess() }", 'import _ "os"'),
    ],
    [
      "a local variable named os in a nested scope",
      kernel(
        "type T struct{}\n\nfunc (T) StartProcess() {}\n\nfunc f() {\n\t_ = os.Args\n\tif true {\n\t\tos := T{}\n\t\tos.StartProcess()\n\t}\n}",
      ),
    ],
    [
      "a range, type-switch and select binding named os",
      kernel(
        "type T struct{}\n\nfunc (T) StartProcess() {}\n\nfunc f(xs []T, v any, ch chan T) {\n\t_ = os.Args\n\tfor _, os := range xs {\n\t\tos.StartProcess()\n\t}\n\tswitch os := v.(type) {\n\tcase T:\n\t\tos.StartProcess()\n\t}\n\tselect {\n\tcase os := <-ch:\n\t\tos.StartProcess()\n\t}\n}",
      ),
    ],
    [
      "a receiver, a named result and a type parameter named os",
      kernel(
        "type T struct{}\n\nfunc (os T) StartProcess() { os.StartProcess() }\n\nfunc g() (os T) { os.StartProcess(); return }\n\nfunc h[os interface{ StartProcess() }](x os) { x.StartProcess() }\n\nvar _ = os_Args\n\nvar os_Args = 1",
        'import _ "os"',
      ),
    ],
    [
      "a closure parameter named os",
      kernel(
        "type T struct{}\n\nfunc (T) StartProcess() {}\n\nvar _ = func(os T) { os.StartProcess() }\n\nvar _ = os.Args",
      ),
    ],
    [
      "StartProcess of an unrelated package (a different import path)",
      {
        "kernel/k.go":
          'package kernel\n\nimport os "example.com/app/fakeos"\n\nfunc f() { os.StartProcess() }\n',
        "fakeos/os.go": "package fakeos\n\nfunc StartProcess() {}\n",
      },
    ],
    [
      "a local package whose name is os",
      {
        "kernel/k.go":
          'package kernel\n\nimport "example.com/app/internal/os"\n\nfunc f() { os.StartProcess() }\n',
        "internal/os/os.go": "package os\n\nfunc StartProcess() {}\n",
      },
    ],
    [
      "comments and strings",
      kernel(
        '// os.StartProcess is forbidden here\nvar doc = "os.StartProcess"\n\n/* os.StartProcess */\nvar _ = os.Args',
      ),
    ],
    [
      "a struct field named StartProcess",
      kernel("type T struct{ StartProcess int }\n\nvar _ = T{StartProcess: 1}\n\nvar _ = os.Args"),
    ],
    [
      "os outside the restricted scope",
      {
        "cmd/main.go":
          'package main\n\nimport "os"\n\nfunc main() { os.StartProcess("x", nil, nil) }\n',
      },
    ],
  ];
  for (const [name, files] of passing)
    test(name, async () => {
      const r = await run(files);
      expect(found(r)).toEqual([]);
      expect(r.outcome).toBe("pass");
    });
});

describe("net.Dial and net.DialTimeout in the host parser", () => {
  test("both are blocked; ParseIP and SplitHostPort are not", async () => {
    const r = await run({
      "hostparse/p.go":
        'package hostparse\n\nimport "net"\n\nfunc parse(s string) {\n\t_ = net.ParseIP(s)\n\t_, _, _ = net.SplitHostPort(s)\n\tnet.Dial("tcp", s)\n\tnet.DialTimeout("tcp", s, 0)\n}\n',
    });
    expect(found(r)).toEqual([
      "hostparse-no-dial hostparse/p.go:8 call",
      "hostparse-no-dial hostparse/p.go:9 call",
    ]);
  });

  test("a generic instantiation and a chained selector", async () => {
    const r = await run(
      {
        "hostparse/p.go":
          'package hostparse\n\nimport "example.com/app/lib"\n\nfunc f() {\n\tlib.Make[int]("x")\n\t_ = lib.Conf.Field\n}\n',
        "lib/lib.go":
          "package lib\n\nfunc Make[T any](string) {}\n\nvar Conf struct{ Field int }\n",
      },
      [
        {
          ...HOST_RULE,
          symbols: [{ package: "example.com/app/lib", names: ["Make", "Conf"] }],
        },
      ],
    );
    expect(found(r)).toEqual([
      "hostparse-no-dial hostparse/p.go:6 call",
      "hostparse-no-dial hostparse/p.go:7 reference",
    ]);
  });
});

describe("what syntax cannot judge is incomplete, never clean", () => {
  test("two dot imports: an unbound exported name is ambiguous", async () => {
    const r = await run(
      kernel('func f() { StartProcess("x", nil, nil) }', 'import (\n\t. "os"\n\t. "strings"\n)'),
    );
    expect([r.outcome, exitStatus(r)]).toEqual(["incomplete", 4]);
    expect(r.reasons[0]).toContain("kernel/k.go:");
    expect(r.reasons[0]).toContain("os.StartProcess (dot import)");
  });

  test("a dot import's composite literal key is ambiguous (a field name or a map key)", async () => {
    const r = await run(kernel("var m = map[any]int{StartProcess: 1}", 'import . "os"'));
    expect(r.outcome).toBe("incomplete");
  });

  test("an unaliased import of an unread module has no known name", async () => {
    const r = await run(
      kernel("var _ = yaml.Marshal", 'import "gopkg.in/yaml.v3"'),
      [{ ...KERNEL_RULE, symbols: [{ package: "gopkg.in/yaml.v3", names: ["Marshal"] }] }],
      { over: {} },
    );
    expect(r.outcome).toBe("incomplete");
    expect(r.reasons[0]).toContain("give it an explicit name");
    // An explicit name makes it judgeable.
    const named = await run(kernel("var _ = yaml.Marshal", 'import yaml "gopkg.in/yaml.v3"'), [
      { ...KERNEL_RULE, symbols: [{ package: "gopkg.in/yaml.v3", names: ["Marshal"] }] },
    ]);
    expect(found(named)).toEqual(["kernel-no-process kernel/k.go:5 reference"]);
  });

  test("the go analyzer not configured: the rule cannot judge its files", async () => {
    const r = await run(kernel('func f() { os.StartProcess("x", nil, nil) }'), [KERNEL_RULE], {
      over: { analyzers: {} },
    });
    expect([r.outcome, exitStatus(r)]).toEqual(["incomplete", 4]);
    expect(r.reasons).toEqual([
      'rule "kernel-no-process" needs go symbol facts for 1 file(s), but the graph\'s go analyzer does not declare them (not configured, unavailable, or a graph produced without them)',
    ]);
  });

  test("invalid syntax is a parse failure (incomplete), not a clean file", async () => {
    const r = await run(kernel("func f( {"));
    expect(r.outcome).toBe("incomplete");
  });
});

describe("scopes, kinds and profiles", () => {
  test("test files are `test` facts: ignoreKinds can exclude them", async () => {
    const files = {
      ...kernel("var _ = os.Args"),
      "kernel/k_test.go":
        'package kernel\n\nimport "os"\n\nfunc g() { os.StartProcess("x", nil, nil) }\n',
    };
    expect(found(await run(files))).toEqual(["kernel-no-process kernel/k_test.go:5 call"]);
    expect(found(await run(files, [{ ...KERNEL_RULE, ignoreKinds: ["test"] }]))).toEqual([]);
  });

  test("a file no build profile builds has no facts and is reported as a coverage gap", async () => {
    const files = {
      ...kernel("var _ = os.Args"),
      "kernel/k_windows.go":
        'package kernel\n\nimport "os"\n\nfunc g() { os.StartProcess("x", nil, nil) }\n',
    };
    const r = await run(files);
    expect(found(r)).toEqual([]);
    expect(r.findings.some((f) => f.rule === "coverage/unsupported-syntax")).toBe(true);
    const windows = await run(files, [KERNEL_RULE], {
      over: { analyzers: { go: { profiles: [{ goos: "windows", goarch: "amd64" }] } } },
    });
    expect(found(windows)).toEqual(["kernel-no-process kernel/k_windows.go:5 call"]);
    // Fail closed on build-excluded files by policy choice.
    const strict = await run(files, [KERNEL_RULE], {
      over: { coverage: { unsupported: "incomplete" } },
    });
    expect(strict.outcome).toBe("incomplete");
  });

  test("check judges only the staged file", async () => {
    const files = {
      ...kernel('func f() { os.StartProcess("x", nil, nil) }'),
      "kernel/other.go":
        'package kernel\n\nimport "os"\n\nfunc g() { os.StartProcess("x", nil, nil) }\n',
    };
    const r = await run(files, [KERNEL_RULE], {
      staged: [{ path: "kernel/other.go", status: "M" }],
    });
    expect(found(r)).toEqual(["kernel-no-process kernel/other.go:5 call"]);
  });

  test("an exception allows one file and member; an unused one is reported", async () => {
    const files = kernel('func f() { os.StartProcess("x", nil, nil) }');
    const reason = "the supervisor starts the sandbox";
    const allowed = await run(files, [
      {
        ...KERNEL_RULE,
        exceptions: [{ path: "kernel/k.go", package: "os", name: "StartProcess", reason }],
      },
    ]);
    expect([allowed.outcome, found(allowed)]).toEqual(["pass", []]);
    const unused = await run(kernel("var _ = os.Args"), [
      {
        ...KERNEL_RULE,
        exceptions: [{ path: "kernel/k.go", package: "os", name: "StartProcess", reason }],
      },
    ]);
    expect(unused.findings.map((f) => f.rule)).toEqual(["policy/unused-exception"]);
  });
});

describe("graph contract", () => {
  const files = kernel('func f() { os.StartProcess("x", nil, nil) }\n\nvar _ = os.Stdin');
  const trusted = {
    graphImport: {
      trustedProducers: [{ producer: "@comforge/validation", reason: "CI artifact" }],
    },
  };

  test("symbol facts round-trip through an exported graph", async () => {
    const fx = fixture({ "go.mod": GO_MOD, ...files });
    fixtures.push(fx);
    const loaded = load(policyWith([KERNEL_RULE], trusted));
    const graph = parseGraph(
      JSON.parse(JSON.stringify(await exportArchitectureGraph(fx.repo(), loaded))),
    );
    expect(graph.analyzers[0]?.facts).toEqual(["symbols"]);
    expect(
      graph.symbols?.map(
        (s) =>
          `${s.path}:${s.line}:${s.column} ${s.package}.${s.symbol} ${s.usage} ${s.resolution} ${s.kind} ${s.via}`,
      ),
    ).toEqual([
      "kernel/k.go:5:12 os.StartProcess call resolved runtime selector",
      "kernel/k.go:7:9 os.Stdin reference resolved runtime selector",
    ]);
    const r = await runArchitecture({ repo: fx.repo(), loaded, mode: "validate", graph });
    expect(found(r)).toEqual(["kernel-no-process kernel/k.go:5 call"]);
  });

  test("a graph produced without symbol facts (an older producer) cannot pass the rule", async () => {
    const fx = fixture({ "go.mod": GO_MOD, ...files });
    fixtures.push(fx);
    const loaded = load(policyWith([KERNEL_RULE], trusted));
    const full = await exportArchitectureGraph(fx.repo(), loaded);
    const { symbols: _dropped, ...older } = full;
    const graph = { ...older, analyzers: older.analyzers.map(({ facts: _f, ...a }) => a) };
    const r = await runArchitecture({ repo: fx.repo(), loaded, mode: "validate", graph });
    expect([r.outcome, exitStatus(r)]).toEqual(["incomplete", 4]);
  });

  test("symbol facts leave dependency edges unchanged, and are produced only when a rule needs them", async () => {
    const fx = fixture({ "go.mod": GO_MOD, ...files });
    fixtures.push(fx);
    const withRule = await buildArchitectureGraph(
      fx.repo(),
      load(policyWith([KERNEL_RULE])).policy,
      "validate",
    );
    const policyWithout = load(policyWith([])).policy;
    const without = await buildArchitectureGraph(fx.repo(), policyWithout, "validate");
    expect(withRule.edges).toEqual(without.edges);
    expect(without.symbols).toBeUndefined();
    expect(without.analyzers[0]?.facts).toBeUndefined();
  });

  test("a schema-invalid fact is refused", () => {
    expect(() =>
      parseGraph({
        schema: "comforge-dependency-graph/v1",
        analyzers: [{ id: "go", language: "go", status: "complete", facts: ["symbols"] }],
        files: [],
        edges: [],
        diagnostics: [],
        symbols: [
          {
            path: "../x.go",
            line: 1,
            package: "os",
            symbol: "X",
            usage: "call",
            resolution: "resolved",
            kind: "runtime",
            via: "selector",
            analyzer: "go",
          },
        ],
      }),
    ).toThrow();
  });

  test("the policy refuses a malformed package or member", () => {
    for (const symbols of [
      [{ package: "./os", names: ["StartProcess"] }],
      [{ package: "os", names: ["os.StartProcess"] }],
      [],
    ])
      expect(() => load(policyWith([{ ...KERNEL_RULE, symbols }]))).toThrow(PolicyError);
  });
});

test("hostile nesting: the use is found (query path) or the run is incomplete, never a silent pass", async () => {
  const deep = `var _ = ${"(".repeat(3000)}os.StartProcess${")".repeat(3000)}`;
  const fast = await run(kernel(deep));
  expect(fast.outcome).not.toBe("pass");
  expect(
    found(fast).length > 0 ||
      fast.reasons.some((x) => x.includes("parse failures") || x.includes("nested deeper")),
  ).toBe(true);
  // A local declaration named like an import forces the full scope walk, whose depth is bounded.
  const walked = await run(
    kernel(
      `func g(os int) {\n\t_ = ${"(".repeat(3000)}os${")".repeat(3000)}\n}\n\nvar _ = os.Args`,
    ),
  );
  expect(walked.outcome).toBe("incomplete");
  expect(
    walked.reasons.some((x) => x.includes("nested deeper") || x.includes("parse failures")),
  ).toBe(true);
});

describe("helpers", () => {
  test("standard library package names", () => {
    expect(["os", "math/rand/v2", "net/http", "go/build/constraint"].map(stdPackageName)).toEqual([
      "os",
      "rand",
      "http",
      "constraint",
    ]);
  });
  test("linkname targets", () => {
    expect(linknameTarget("os.startProcess")).toEqual({ package: "os", symbol: "startProcess" });
    expect(linknameTarget("github.com/a/b.v2.F")).toEqual({
      package: "github.com/a/b",
      symbol: "v2.F",
    });
    expect(linknameTarget("noDot")).toBeUndefined();
  });
});

describe("independent review reproductions", () => {
  test("review B1: two entries naming one package are merged, never overwritten", async () => {
    const r = await run(kernel('func f() { os.StartProcess("x", nil, nil); os.Exit(1) }'), [
      {
        ...KERNEL_RULE,
        symbols: [
          { package: "os", names: ["StartProcess"] },
          { package: "os", names: ["Exit"] },
        ],
      },
    ]);
    expect(r.findings.map((f) => f.message.split(",")[0])).toEqual([
      "calls os.Exit",
      "calls os.StartProcess",
    ]);
  });
});

describe("the fast path is sound when an import's name is not guessed (revision M1)", () => {
  // The package clause names the package `odd`; nothing about its path suggests it.
  const files = (body: string) => ({
    "kernel/k.go": `package kernel\n\nimport "example.com/app/weird"\n\n${body}\n`,
    "weird/w.go": "package odd\n\nfunc Run() {}\n",
  });
  const rule = { ...KERNEL_RULE, symbols: [{ package: "example.com/app/weird", names: ["Run"] }] };
  test("never declared elsewhere: resolved", async () => {
    expect(found(await run(files("func f() { odd.Run() }"), [rule]))).toEqual([
      "kernel-no-process kernel/k.go:5 call",
    ]);
  });
  test("also declared locally somewhere: ambiguous, so incomplete — never a silent pass", async () => {
    const r = await run(files("func f() { odd.Run() }\n\nfunc g(odd int) { _ = odd }"), [rule]);
    expect(r.outcome).toBe("incomplete");
  });
});

describe("independent review of the revision: reproductions", () => {
  test("R5: a float literal ending in `.` does not hide a local declaration", async () => {
    const r = await run(
      kernel(
        "type T struct{}\n\nfunc (T) StartProcess() {}\n\nfunc f() {\n\tx := 1.\n\tos := T{}\n\tos.StartProcess()\n\t_ = x\n}\n\nvar _ = os.Args",
      ),
    );
    expect(found(r)).toEqual([]);
  });

  test("R6: every type parameter of a list is in scope across the list", async () => {
    const r = await run(
      kernel("func f[S ~[]E, E comparable](s S) {}\n\nvar _ = Args", 'import . "os"'),
      [{ ...KERNEL_RULE, symbols: [{ package: "os", names: ["E", "S"] }] }],
    );
    expect(found(r)).toEqual([]);
  });

  test("a receiver's type parameter shadows an import inside the method", async () => {
    const r = await run(
      kernel("type L[T any] struct{}\n\nfunc (r L[os]) M() { var x os; _ = x }\n\nvar _ = os.Args"),
    );
    expect(found(r)).toEqual([]);
  });
});
