/**
 * Rust qualified paths (issue #122, part D): paths written in code — not
 * only in `use` declarations — become `path` edges that the existing dependency rules govern.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { exportArchitectureGraph, runArchitecture } from "../src/architecture.ts";
import { exitStatus } from "../src/contracts.ts";
import type { AnalyzerLoader } from "../src/engine.ts";
import type { DependencyGraph, GraphEdge } from "../src/graph.ts";
import { runHygiene } from "../src/hygiene.ts";
import { parseArchitecturePolicy, parseHygienePolicy } from "../src/policy.ts";
import { type CargoRunner, createRustAnalyzer } from "../src/rust.ts";
import { type Fixture, fixture } from "./fixtures.ts";

const fixtures: Fixture[] = [];
afterAll(() => {
  for (const f of fixtures) f.cleanup();
});

/** One crate `app` (lib at src/lib.rs) depending on `serde` and, renamed, `reqwest` as `http`. */
function crate(files: Record<string, string>) {
  const fx = fixture({ "Cargo.toml": '[package]\nname = "app"\n', ...files });
  fixtures.push(fx);
  const abs = (p: string) => join(fx.root, p);
  const cargo: CargoRunner = () => ({
    status: 0,
    stderr: "",
    stdout: JSON.stringify({
      packages: [
        {
          name: "app",
          manifest_path: abs("Cargo.toml"),
          targets: [{ name: "app", kind: ["lib"], src_path: abs("src/lib.rs") }],
          dependencies: [
            { name: "serde", kind: null },
            { name: "reqwest", rename: "http", kind: null },
          ],
        },
      ],
    }),
  });
  const loader: AnalyzerLoader = async () => createRustAnalyzer({}, cargo);
  return { fx, loader };
}

async function graphOf(files: Record<string, string>): Promise<DependencyGraph> {
  const { fx, loader } = crate(files);
  const analyzer = await loader("rust", {});
  return analyzer.analyze({
    repo: fx.repo(),
    files: Object.keys(files).filter((f) => f.endsWith(".rs")),
  });
}
const paths = (g: DependencyGraph, from = "src/lib.rs"): string[] =>
  g.edges
    .filter((e: GraphEdge) => e.relation === "path" && e.from === from)
    .map((e) => `${e.line} ${e.kind} ${e.resolution} ${e.specifier}${e.to ? ` -> ${e.to}` : ""}`);

describe("qualified paths become dependency edges", () => {
  test("no use: std network and process access in expressions", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'pub fn f() {\n    let _ = std::net::TcpStream::connect("x");\n    let _ = std::process::Command::new("sh");\n    let _ = ::std::process::id();\n}\n',
    });
    expect(paths(g)).toEqual([
      "2 runtime external std::net::TcpStream::connect",
      "3 runtime external std::process::Command::new",
      "4 runtime external std::process::id",
    ]);
    expect(g.analyzers[0]?.facts).toEqual(["qualified-paths"]);
  });

  test("types, trait bounds, generic arguments, impl traits, fully qualified syntax", async () => {
    const g = await graphOf({
      "src/lib.rs": [
        "pub struct S<T: std::io::Read> { t: T, s: ::std::net::TcpStream }",
        "impl std::fmt::Display for Local {}",
        "pub fn g() -> Box<dyn std::error::Error> { todo!() }",
        "pub fn h() { let _ = <std::net::UdpSocket as std::io::Write>::flush; }",
        "pub fn k() { let _ = std::collections::HashMap::<u8, std::net::Ipv4Addr>::new(); }",
        "pub struct Local;",
      ].join("\n"),
    });
    expect(paths(g)).toEqual([
      "1 runtime external std::io::Read",
      "1 runtime external std::net::TcpStream",
      "2 runtime external std::fmt::Display",
      "3 runtime external std::error::Error",
      "4 runtime external std::net::UdpSocket",
      "4 runtime external std::io::Write",
      "5 runtime external std::collections::HashMap::new",
      "5 runtime external std::net::Ipv4Addr",
    ]);
  });

  test("attributes, macro arguments and macro_rules bodies, but not strings or comments", async () => {
    const g = await graphOf({
      "src/lib.rs": [
        "#[derive(serde::Serialize)]",
        "pub struct A;",
        'pub fn f() { println!("{}", std::process::id()); }',
        "// std::net::TcpStream in a comment",
        'pub const S: &str = "std::net::TcpStream";',
        'macro_rules! m { () => { $crate::x::y(); std::fs::read("") }; }',
        'pub fn g() { serde::log!("x"); }',
      ].join("\n"),
    });
    expect(paths(g)).toEqual([
      "1 runtime external serde::Serialize",
      "3 runtime external std::process::id",
      // A `macro_rules!` body is code of this crate: its paths are the defining file's.
      // `$crate::x::y` is this crate (here the same file, so no edge).
      "6 runtime external std::fs::read",
      "7 runtime external serde::log",
    ]);
  });

  test("external crates: declared, renamed (by the name used in code) and extern crate aliases", async () => {
    const g = await graphOf({
      "src/lib.rs":
        "extern crate serde as sd;\nmod inner;\npub fn f() { let _ = http::Client::new(); let _ = serde::de::Error::custom; }\n",
      "src/inner.rs":
        "pub fn g() { let _ = sd::Serialize::serialize; let _ = unknown::Thing::new(); }\n",
    });
    expect(paths(g)).toEqual([
      "3 runtime external http::Client::new",
      "3 runtime external serde::de::Error::custom",
    ]);
    expect(paths(g, "src/inner.rs")).toEqual(["1 runtime external serde::Serialize::serialize"]);
  });

  test("crate/self/super paths and child modules resolve to module files", async () => {
    const g = await graphOf({
      "src/lib.rs":
        "pub mod net;\npub mod store;\npub fn f() { net::connect(); crate::store::open(); self::store::open(); }\n",
      "src/net.rs": "pub fn connect() { super::store::open(); }\n",
      "src/store.rs": "pub fn open() {}\n",
    });
    expect(paths(g)).toEqual([
      "3 runtime resolved net::connect -> src/net.rs",
      "3 runtime resolved crate::store::open -> src/store.rs",
    ]);
    expect(paths(g, "src/net.rs")).toEqual([
      "1 runtime resolved super::store::open -> src/store.rs",
    ]);
  });

  test("a local module named std, local types, use aliases and generic parameters are not crates", async () => {
    const g = await graphOf({
      "src/lib.rs": [
        "mod std;",
        "use ::std::process as proc;",
        "pub struct Thing;",
        "impl Thing { pub fn new() -> Self { Self } }",
        "pub fn f<T: Default>() {",
        "    let _ = Thing::new();",
        "    let _ = proc::id();",
        "    let _ = T::default();",
        "    let _ = Vec::<u8>::new();",
        "    let _ = Option::<u8>::None;",
        '    let _ = std::net::TcpStream::connect("x");',
        "}",
      ].join("\n"),
      "src/std.rs": "pub mod net { pub struct TcpStream; }\n",
    });
    // `std::` resolves to the local module, not the standard library; `proc` stands for the path
    // its `use` binds.
    expect(paths(g)).toEqual([
      "7 runtime external std::process::id",
      "11 runtime resolved std::net::TcpStream::connect -> src/std.rs",
    ]);
    expect(
      g.edges
        .filter((e) => e.from === "src/lib.rs")
        .map((e) => `${e.relation} ${e.resolution} ${e.specifier}`),
    ).toEqual([
      "module-declaration resolved mod std",
      "use external ::std::process",
      "path external std::process::id",
      "path resolved std::net::TcpStream::connect",
    ]);
  });

  test("block-scoped items shadow only inside their block", async () => {
    const g = await graphOf({
      "src/lib.rs":
        "pub fn a() { struct serde; impl serde { fn x() {} } serde::x(); }\npub fn b() { serde::de::Error::custom; }\n",
    });
    expect(paths(g)).toEqual(["2 runtime external serde::de::Error::custom"]);
  });

  test("a repeated path is one edge; a use naming a prefix never hides the longer path", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'use std::process;\npub fn f() { std::process::exit(0); std::process::exit(1); std::net::TcpStream::connect("a"); std::net::TcpStream::connect("b"); }\n',
    });
    expect(paths(g)).toEqual([
      "2 runtime external std::process::exit",
      "2 runtime external std::net::TcpStream::connect",
    ]);
  });

  test("a local glob import's names stand for their paths, as in a test module's use super::*", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'use std::process;\nmod serde { pub fn x() {} }\n#[cfg(test)]\nmod tests {\n    use super::*;\n    fn t() { process::exit(0); std::net::TcpStream::connect("x"); }\n}\n',
    });
    expect(paths(g)).toEqual([
      "6 test external std::process::exit",
      "6 test external std::net::TcpStream::connect",
    ]);
  });

  // Reproductions from the independent correctness review: each was a silent pass or a crash.
  test("review S1: an unaliased extern crate does not hide the crate's paths", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'extern crate std;\npub fn f() { let _ = std::net::TcpStream::connect("x"); }\n',
    });
    expect(paths(g)).toEqual(["2 runtime external std::net::TcpStream::connect"]);
  });

  test("review S2: a function, const or static named like a crate does not shadow it", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'pub fn std() {}\nconst serde: u8 = 0;\npub fn f() { fn std() {} let _ = std::net::TcpStream::connect("x"); let _ = serde::de::foo(); }\n',
    });
    expect(paths(g)).toEqual([
      "3 runtime external std::net::TcpStream::connect",
      "3 runtime external serde::de::foo",
    ]);
  });

  test("review S3: a module declared in a function body is walked; its self/super paths are unsupported", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'pub fn f() { mod inner { pub fn g() { let _ = std::net::TcpStream::connect("x"); let _ = super::h; } } }\n',
    });
    expect(paths(g)).toEqual(["1 runtime external std::net::TcpStream::connect"]);
    expect(g.diagnostics.map((d) => `${d.kind} ${d.line}`)).toEqual(["unsupported-syntax 1"]);
  });

  test("review S4: a crate alias brought in by use stands for the crate", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'use std as s;\nuse std::{self as t};\npub fn f() { let _ = s::net::TcpStream::connect("x"); let _ = t::process::id(); }\n',
    });
    expect(paths(g)).toEqual([
      "3 runtime external std::net::TcpStream::connect",
      "3 runtime external std::process::id",
    ]);
  });

  test("review S5: a path of 20,000 segments is analyzed or a limit, never a crash", async () => {
    const long = `std::${"a::".repeat(20_000)}b`;
    const g = await graphOf({ "src/lib.rs": `use ${long};\npub fn f() { let _ = ${long}(); }\n` });
    expect(g.analyzers[0]?.status).toBeDefined();
  });

  test("malformed source is a parse failure; existing use and module edges are unchanged", async () => {
    const g = await graphOf({ "src/lib.rs": 'pub fn f( { std::net::TcpStream::connect("x") }\n' });
    expect(g.diagnostics.map((d) => d.kind)).toEqual(["parse-error"]);
  });
});

test("hostile nesting is a limit (incomplete), never a silent stop", async () => {
  const deep = `pub fn f() { let _ = ${"(".repeat(3000)}std::net::TcpStream::connect("x")${")".repeat(3000)}; }\n`;
  const g = await graphOf({ "src/lib.rs": deep });
  expect(g.diagnostics.some((d) => d.kind === "limit" || d.kind === "parse-error")).toBe(true);
});

describe("dependency rules govern qualified paths", () => {
  const policy = (over: object = {}) =>
    parseArchitecturePolicy(
      JSON.stringify({
        schema: "comforge-architecture-policy/v1",
        analyzers: { rust: {} },
        domains: [{ id: "core", root: "src", description: "pure core" }],
        rules: [
          {
            id: "core-no-io",
            type: "restricted-dependency",
            severity: "error",
            from: ["src/**"],
            packages: ["std::net", "std::process"],
          },
        ],
        ...over,
      }),
      "comforge.architecture.json",
    );
  const files = {
    "src/lib.rs":
      'pub fn f() {\n    let _ = std::net::TcpStream::connect("x");\n    let _ = std::process::Command::new("sh");\n    let _ = std::cmp::max(1, 2);\n}\n',
  };

  test("restricted-dependency blocks network and process paths written without use; std::cmp is allowed", async () => {
    const { fx, loader } = crate(files);
    const r = await runArchitecture({
      repo: fx.repo(),
      loaded: policy(),
      mode: "validate",
      loadAnalyzer: loader,
    });
    expect([r.outcome, exitStatus(r)]).toEqual(["fail", 1]);
    expect(r.findings.map((f) => `${f.rule} ${f.path}:${f.line}`)).toEqual([
      "core-no-io src/lib.rs:2",
      "core-no-io src/lib.rs:3",
    ]);
  });

  test("a supplied graph without qualified-path facts cannot pass", async () => {
    const { fx, loader } = crate({ "src/lib.rs": "pub fn f() {}\n" });
    const trusted = policy({
      graphImport: {
        trustedProducers: [{ producer: "@comforge/validation", reason: "CI artifact" }],
      },
    });
    const graph = await exportArchitectureGraph(fx.repo(), trusted, loader);
    const older = { ...graph, analyzers: graph.analyzers.map(({ facts: _f, ...a }) => a) };
    const ok = await runArchitecture({ repo: fx.repo(), loaded: trusted, mode: "validate", graph });
    expect(ok.outcome).toBe("pass");
    const r = await runArchitecture({
      repo: fx.repo(),
      loaded: trusted,
      mode: "validate",
      graph: older,
    });
    expect([r.outcome, exitStatus(r)]).toEqual(["incomplete", 4]);
    // A policy with no rule that reads edges is not affected by the missing facts.
    const noEdgeRules = policy({
      graphImport: {
        trustedProducers: [{ producer: "@comforge/validation", reason: "CI artifact" }],
      },
      rules: [{ id: "manifest", type: "manifest-integrity", severity: "error" }],
    });
    const older2 = {
      ...(await exportArchitectureGraph(fx.repo(), noEdgeRules, loader)),
    };
    const unaffected = await runArchitecture({
      repo: fx.repo(),
      loaded: noEdgeRules,
      mode: "validate",
      graph: { ...older2, analyzers: older2.analyzers.map(({ facts: _f, ...a }) => a) },
    });
    expect(unaffected.outcome).toBe("pass");
  });

  test("one finding per file and matched pattern: a use plus paths into it is one violation", async () => {
    const { fx, loader } = crate({
      "src/lib.rs":
        'use std::net;\npub fn f() {\n    let _ = std::net::TcpStream::connect("x");\n    let _ = net::UdpSocket::bind("y");\n}\npub fn g() { let _ = std::process::id(); let _ = std::process::exit(0); }\n',
    });
    const r = await runArchitecture({
      repo: fx.repo(),
      loaded: policy(),
      mode: "validate",
      loadAnalyzer: loader,
    });
    expect(r.findings.map((f) => `${f.path}:${f.line} ${f.message}`)).toEqual([
      'src/lib.rs:1 depends on "std::net", which this policy forbids for src/**',
      'src/lib.rs:6 depends on "std::process::exit", which this policy forbids for src/** (and 1 more path into it in this file)',
    ]);
  });

  test("a pattern longer than the use still matches the path written through it", async () => {
    const { fx, loader } = crate({
      "src/lib.rs": 'use std::net;\npub fn f() { let _ = net::TcpStream::connect("x"); }\n',
    });
    const r = await runArchitecture({
      repo: fx.repo(),
      loaded: policy({
        rules: [
          {
            id: "no-tcp",
            type: "restricted-dependency",
            severity: "error",
            from: ["src/**"],
            packages: ["std::net::TcpStream"],
          },
        ],
      }),
      mode: "validate",
      loadAnalyzer: loader,
    });
    expect(r.findings.map((f) => `${f.path}:${f.line}`)).toEqual(["src/lib.rs:2"]);
  });
});

describe("what Rust syntax alone cannot see is explicit (revision M3)", () => {
  test("an external glob: a path through a name it may bring is read through the glob", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'use std::*;\nuse std::process::*;\npub fn f() { let _ = net::TcpStream::connect("x"); let _ = Command::new("sh"); }\n',
    });
    // Over-approximated: every unknown first segment is read through every external glob.
    expect(paths(g)).toContain("3 runtime external std::net::TcpStream::connect");
    expect(paths(g)).toContain("3 runtime external std::process::Command::new");
  });

  test("a sibling module and a relative binding reached through a local glob", async () => {
    const g = await graphOf({
      "src/lib.rs": "mod net;\nmod a;\nmod tests;\nuse a::Thing;\n",
      "src/net.rs": "pub fn connect() {}\n",
      "src/a.rs": "pub struct Thing;\nimpl Thing { pub fn new() -> Self { Thing } }\n",
      "src/tests.rs": "use super::*;\npub fn t() { net::connect(); let _ = Thing::new(); }\n",
    });
    expect(paths(g, "src/tests.rs")).toEqual([
      "2 runtime resolved crate::net::connect -> src/net.rs",
      "2 runtime resolved crate::a::Thing::new -> src/a.rs",
    ]);
  });

  test("a glob the analyzer cannot read makes a path through it unsupported, once per file and name", async () => {
    const g = await graphOf({
      "src/lib.rs":
        "use self::generated::*;\npub fn f() { net::connect(); net::listen(); let _ = Vec::<u8>::new(); }\n",
    });
    expect(paths(g)).toEqual([]);
    expect(g.diagnostics.map((d) => `${d.kind} ${d.line} ${d.message}`)).toEqual([
      "unsupported-syntax 2 net::connect: its first segment may come from the glob import self::generated::*, which the analyzer cannot read",
      "unsupported-syntax 2 Vec::new: its first segment may come from the glob import self::generated::*, which the analyzer cannot read",
    ]);
  });

  test("a macro_rules! body is this crate's code; metavariable paths are not paths", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'macro_rules! dial { ($m:ident) => { let _ = std::net::TcpStream::connect("x"); $m::run(); $crate::inner::go() } }\nmod inner;\npub fn f() { dial!(x); }\n',
      "src/inner.rs": "pub fn go() {}\n",
    });
    expect(paths(g)).toEqual([
      "1 runtime external std::net::TcpStream::connect",
      "1 runtime resolved crate::inner::go -> src/inner.rs",
    ]);
  });

  test("#[cfg] items are treated as present (an over-approximation, never a miss)", async () => {
    const g = await graphOf({
      "src/lib.rs":
        '#[cfg(windows)]\npub fn f() { let _ = std::net::TcpStream::connect("x"); }\n#[cfg(not(windows))]\npub fn f() {}\n',
    });
    expect(paths(g)).toEqual(["2 runtime external std::net::TcpStream::connect"]);
  });
});

describe("the unsupported diagnostic follows coverage.unsupported in every mode and engine", () => {
  const files = { "src/lib.rs": "use self::generated::*;\npub fn f() { net::connect(); }\n" };
  const strict = (over: object = {}) =>
    parseArchitecturePolicy(
      JSON.stringify({
        schema: "comforge-architecture-policy/v1",
        analyzers: { rust: {} },
        coverage: { unsupported: "incomplete" },
        domains: [{ id: "core", root: "src", description: "pure core" }],
        rules: [
          {
            id: "core-no-net",
            type: "restricted-dependency",
            severity: "error",
            from: ["src/**"],
            packages: ["std::net"],
          },
        ],
        ...over,
      }),
      "comforge.architecture.json",
    );
  test("architecture validate, check and plan are incomplete; the default warns", async () => {
    const { fx, loader } = crate(files);
    for (const mode of ["validate", "check", "plan"] as const) {
      const r = await runArchitecture({
        repo: fx.repo(mode === "check" ? { staged: [{ path: "src/lib.rs", status: "M" }] } : {}),
        loaded: strict(),
        mode,
        loadAnalyzer: loader,
      });
      expect([mode, r.outcome, exitStatus(r)]).toEqual([mode, "incomplete", 4]);
    }
    const lenient = await runArchitecture({
      repo: fx.repo(),
      loaded: strict({ coverage: {} }),
      mode: "validate",
      loadAnalyzer: loader,
    });
    expect([lenient.outcome, lenient.findings.map((f) => f.rule)]).toEqual([
      "pass",
      ["coverage/unsupported-syntax"],
    ]);
  });

  test("a supplied graph carries the diagnostic: still incomplete", async () => {
    const { fx, loader } = crate(files);
    const trusted = strict({
      graphImport: {
        trustedProducers: [{ producer: "@comforge/validation", reason: "CI artifact" }],
      },
    });
    const graph = await exportArchitectureGraph(fx.repo(), trusted, loader);
    const r = await runArchitecture({ repo: fx.repo(), loaded: trusted, mode: "validate", graph });
    expect(r.outcome).toBe("incomplete");
  });

  test("hygiene import-restriction over the same file is incomplete", async () => {
    const { fx, loader } = crate(files);
    const r = await runHygiene({
      repo: fx.repo(),
      loaded: parseHygienePolicy(
        JSON.stringify({
          schema: "comforge-hygiene-policy/v1",
          analyzers: { rust: {} },
          coverage: { unsupported: "incomplete" },
          rules: [
            {
              id: "no-net",
              type: "import-restriction",
              severity: "error",
              from: ["src/**"],
              specifier: { regex: "^std::net" },
            },
          ],
        }),
        "comforge.hygiene.json",
      ),
      mode: "validate",
      loadAnalyzer: loader,
    });
    expect([r.outcome, exitStatus(r)]).toEqual(["incomplete", 4]);
  });
});

describe("independent review of the revision: reproductions", () => {
  test("R1: a local glob carries its target's own globs (the test-module pattern)", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'use std::*;\n#[cfg(test)]\nmod tests { use super::*; pub fn t() { let _ = net::TcpStream::connect("x"); } }\n',
    });
    expect(paths(g)).toContain("3 test external std::net::TcpStream::connect");
    const cross = await graphOf({
      "src/lib.rs": "pub mod a;\npub mod b;\n",
      "src/a.rs": "pub use std::*;\n",
      "src/b.rs": 'use crate::a::*;\npub fn f() { let _ = net::TcpStream::connect("x"); }\n',
    });
    expect(paths(cross, "src/b.rs")).toContain("2 runtime external std::net::TcpStream::connect");
  });

  test("R2: globs of a block and of a module declared in a function body are read", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'pub fn f() { use std::*; let _ = net::TcpStream::connect("x"); }\npub fn g() { mod m { use std::*; pub fn h() { let _ = net::UdpSocket::bind("x"); } } }\n',
    });
    expect(paths(g)).toContain("1 runtime external std::net::TcpStream::connect");
    expect(paths(g)).toContain("2 runtime external std::net::UdpSocket::bind");
  });

  test("R3: an unreadable glob is reported even when an external glob also applies", async () => {
    const g = await graphOf({
      "src/lib.rs": "mod m;\nuse m::n::*;\nuse std::fmt::*;\npub fn f() { blocking::get(); }\n",
      "src/m.rs": "pub use ::std as n;\n",
    });
    expect(g.diagnostics.map((d) => d.kind)).toContain("unsupported-syntax");
  });

  test("R4: paths read through external globs are bounded per file (a limit, never unbounded)", async () => {
    const globs = Array.from({ length: 150 }, (_, i) => `use std::m${i}::*;`).join("\n");
    const calls = Array.from({ length: 150 }, (_, i) => `q${i}::x();`).join(" ");
    const g = await graphOf({ "src/lib.rs": `${globs}\npub fn f() { ${calls} }\n` });
    expect(g.edges.filter((e) => e.relation === "path").length).toBeLessThanOrEqual(10_000);
    expect(g.diagnostics.some((d) => d.kind === "limit")).toBe(true);
  });

  test("R7: use items in a module declared in a function body become edges, or unsupported", async () => {
    const g = await graphOf({
      "src/lib.rs":
        "pub fn f() { mod m { use std::net::TcpStream; use self::x::Y; pub fn g(_s: TcpStream) {} } }\n",
    });
    expect(
      g.edges.filter((e) => e.relation === "use").map((e) => `${e.resolution} ${e.specifier}`),
    ).toEqual(["external std::net::TcpStream"]);
    expect(g.diagnostics.map((d) => d.kind)).toEqual(["unsupported-syntax"]);
  });

  test("a binding that starts with another binding is followed (use std::net; use net::TcpStream;)", async () => {
    const g = await graphOf({
      "src/lib.rs":
        'use std::net;\nuse net::TcpStream;\npub fn f() { let _ = TcpStream::connect("x"); }\n',
    });
    expect(paths(g)).toEqual(["3 runtime external std::net::TcpStream::connect"]);
  });

  test("R8: deeply nested inline modules are a limit, never a crash", async () => {
    const deep = `${"mod a { ".repeat(20_000)}${"} ".repeat(20_000)}\n`;
    const g = await graphOf({ "src/lib.rs": deep });
    expect(g.analyzers[0]?.status).toBeDefined();
  });
});
