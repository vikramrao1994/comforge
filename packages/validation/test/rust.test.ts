import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { AnalyzerUnavailable } from "../src/analyzers.ts";
import type { GraphEdge } from "../src/graph.ts";
import { type CargoRunner, createRustAnalyzer, flattenUse } from "../src/rust.ts";
import { fixture } from "./fixtures.ts";

const fx = fixture({
  "crates/core/Cargo.toml": '[package]\nname = "app-core"\n',
  "crates/core/src/lib.rs": [
    "pub mod model;",
    "mod store;",
    '#[path = "custom/thing.rs"]',
    "mod thing;",
    "mod absent;",
    "#[cfg(test)]",
    "mod tests {",
    "    use super::model::Item;",
    "}",
    "pub mod inline {",
    "    pub mod deep;",
    "    use crate::store::Db;",
    "}",
    "use std::fmt;",
    "use serde::Serialize;",
    "use mystery::Thing;",
    'include!("generated.rs");',
    'pub const ROOT: &str = "photos/root";',
  ].join("\n"),
  "crates/core/src/model.rs": "pub mod sub;\npub struct Item;\nuse super::store;\n",
  "crates/core/src/model/sub.rs": "use crate::model::Item;\n",
  "crates/core/src/store/mod.rs": "pub mod sql;\npub struct Db;\n",
  "crates/core/src/store/sql.rs": "use super::Db;\n",
  "crates/core/src/custom/thing.rs": "pub fn t() {}\n",
  "crates/core/src/inline/deep.rs": "pub fn d() {}\n",
  "crates/core/src/main.rs": "use app_core::store::Db;\nmod cli;\n",
  "crates/core/src/cli.rs": "pub fn run() {}\n",
  "crates/core/tests/integration.rs": "use app_core::model::{Item, sub};\n",
  "crates/web/Cargo.toml": '[package]\nname = "web"\n',
  "crates/web/src/lib.rs":
    "extern crate app_core;\nuse app_core::model::Item;\nuse ::app_core::*;\n",
  "crates/broken/Cargo.toml": '[package]\nname = "broken"\n',
  "crates/broken/src/lib.rs": "fn ( {\n",
  "crates/orphan.rs": "pub fn alone() {}\n",
});
afterAll(() => fx.cleanup());

const abs = (p: string) => join(fx.root, p);
const metadata = (extra: object[] = []) =>
  JSON.stringify({
    packages: [
      {
        name: "app-core",
        manifest_path: abs("crates/core/Cargo.toml"),
        targets: [
          { name: "app_core", kind: ["lib"], src_path: abs("crates/core/src/lib.rs") },
          { name: "app-core", kind: ["bin"], src_path: abs("crates/core/src/main.rs") },
          {
            name: "integration",
            kind: ["test"],
            src_path: abs("crates/core/tests/integration.rs"),
          },
        ],
        dependencies: [{ name: "serde", kind: null }],
      },
      {
        name: "web",
        manifest_path: abs("crates/web/Cargo.toml"),
        targets: [{ name: "web", kind: ["lib"], src_path: abs("crates/web/src/lib.rs") }],
        dependencies: [
          { name: "app-core", kind: null, path: abs("crates/core") },
          { name: "app-core", rename: "testkit", kind: "dev", path: abs("crates/core") },
        ],
      },
      {
        name: "broken",
        manifest_path: abs("crates/broken/Cargo.toml"),
        targets: [{ name: "broken", kind: ["lib"], src_path: abs("crates/broken/src/lib.rs") }],
        dependencies: [],
      },
      ...extra,
    ],
  });
const cargo =
  (stdout: string): CargoRunner =>
  () => ({ status: 0, stdout, stderr: "" });

describe("Rust analyzer", async () => {
  const analyzer = await createRustAnalyzer({ workspace: "crates" }, cargo(metadata()));
  const graph = await analyzer.analyze({
    repo: fx.repo(),
    files: ["crates/orphan.rs"],
    literalPrefixes: ["photos/"],
  });
  const edge = (from: string, specifier: string): GraphEdge => {
    const e = graph.edges.find((x) => x.from === from && x.specifier === specifier);
    if (!e) throw new Error(`no edge ${from} ${specifier}`);
    return e;
  };
  const lib = "crates/core/src/lib.rs";

  test("module declarations: x.rs, x/mod.rs, #[path], inline nesting, non-mod.rs children", () => {
    expect(edge(lib, "mod model").to).toBe("crates/core/src/model.rs");
    expect(edge(lib, "mod store").to).toBe("crates/core/src/store/mod.rs");
    expect(edge(lib, "mod thing").to).toBe("crates/core/src/custom/thing.rs");
    expect(edge(lib, "mod deep").to).toBe("crates/core/src/inline/deep.rs");
    expect(edge("crates/core/src/model.rs", "mod sub").to).toBe("crates/core/src/model/sub.rs");
    expect(edge("crates/core/src/store/mod.rs", "mod sql").to).toBe("crates/core/src/store/sql.rs");
    expect(edge(lib, "mod absent").resolution).toBe("unresolved");
  });

  test("use paths: crate::, self::, super::, bin to its own library, cross-crate path dependency", () => {
    expect(edge("crates/core/src/model/sub.rs", "crate::model::Item")).toMatchObject({
      to: "crates/core/src/model.rs",
      names: ["Item"],
    });
    expect(edge("crates/core/src/model.rs", "super::store").to).toBe(
      "crates/core/src/store/mod.rs",
    );
    expect(edge("crates/core/src/store/sql.rs", "super::Db").to).toBe(
      "crates/core/src/store/mod.rs",
    );
    expect(edge(lib, "crate::store::Db").to).toBe("crates/core/src/store/mod.rs");
    expect(edge("crates/core/src/main.rs", "app_core::store::Db").to).toBe(
      "crates/core/src/store/mod.rs",
    );
    expect(edge("crates/web/src/lib.rs", "app_core::model::Item").to).toBe(
      "crates/core/src/model.rs",
    );
    expect(edge("crates/web/src/lib.rs", "::app_core::*").to).toBe("crates/core/src/lib.rs");
    expect(edge("crates/web/src/lib.rs", "::app_core")).toMatchObject({
      relation: "extern-crate",
      to: lib,
    });
  });

  test("test code is kind test: #[cfg(test)] modules and integration-test roots", () => {
    expect(edge(lib, "super::model::Item")).toMatchObject({
      kind: "test",
      to: "crates/core/src/model.rs",
    });
    expect(edge("crates/core/tests/integration.rs", "app_core::model::sub")).toMatchObject({
      kind: "test",
      to: "crates/core/src/model/sub.rs",
    });
    expect(edge(lib, "crate::store::Db").kind).toBe("runtime");
  });

  test("standard library and declared registry crates are external; unknown names are unresolved", () => {
    expect(edge(lib, "std::fmt").resolution).toBe("external");
    expect(edge(lib, "serde::Serialize").resolution).toBe("external");
    expect(edge(lib, "mystery::Thing").resolution).toBe("unresolved");
  });

  test("include! is reported as unsupported, not followed", () => {
    expect(
      graph.edges.filter((e) => e.resolution === "unsupported").map((e) => [e.from, e.specifier]),
    ).toEqual([[lib, 'include!("generated.rs")']]);
  });

  test("Cargo path dependencies are package edges, with dev kind as test", () => {
    expect(
      graph.edges
        .filter((e) => e.relation === "package-dependency")
        .map((e) => [e.specifier, e.kind, e.to]),
    ).toEqual([
      ["app_core", "runtime", "crates/core/Cargo.toml"],
      ["testkit", "test", "crates/core/Cargo.toml"],
    ]);
  });

  test("syntax errors and files no crate reaches are reported", () => {
    expect(graph.files.find((f) => f.path === "crates/broken/src/lib.rs")?.parsed).toBe(false);
    expect(graph.diagnostics.map((d) => [d.kind, d.path])).toEqual([
      ["parse-error", "crates/broken/src/lib.rs"],
      ["unresolved", "crates/orphan.rs"],
    ]);
    expect(graph.analyzers[0]?.status).toBe("partial");
  });

  test("string literals for literal-ownership rules", () => {
    expect(graph.literals).toEqual([
      { analyzer: "rust", path: lib, line: 18, value: "photos/root" },
    ]);
  });

  test("deterministic", async () => {
    expect(
      await analyzer.analyze({
        repo: fx.repo(),
        files: ["crates/orphan.rs"],
        literalPrefixes: ["photos/"],
      }),
    ).toEqual(graph);
  });
});

describe("Cargo is authoritative and contained", () => {
  test("no cargo on PATH: the analyzer is unavailable", async () => {
    const analyzer = await createRustAnalyzer({}, () => ({
      status: null,
      stdout: "",
      stderr: "spawn cargo ENOENT",
    }));
    await expect(analyzer.analyze({ repo: fx.repo(), files: [] })).rejects.toBeInstanceOf(
      AnalyzerUnavailable,
    );
  });

  test("cargo metadata failing: unavailable, with Cargo's message", async () => {
    const analyzer = await createRustAnalyzer({}, () => ({
      status: 101,
      stdout: "",
      stderr: "error: failed to parse manifest",
    }));
    await expect(analyzer.analyze({ repo: fx.repo(), files: [] })).rejects.toThrow(
      "failed to parse manifest",
    );
  });

  test("a package outside the repository root is refused", async () => {
    const outside = {
      name: "evil",
      manifest_path: "/etc/evil/Cargo.toml",
      targets: [{ name: "evil", kind: ["lib"], src_path: "/etc/evil/src/lib.rs" }],
      dependencies: [],
    };
    const analyzer = await createRustAnalyzer({ workspace: "crates" }, cargo(metadata([outside])));
    const g = await analyzer.analyze({ repo: fx.repo(), files: [] });
    expect(g.files.some((f) => f.path.includes("evil") || f.path.startsWith("/"))).toBe(false);
    expect(
      g.diagnostics.some(
        (d) => d.message === "package evil is outside the repository root; skipped",
      ),
    ).toBe(true);
  });
});

test("use trees flatten to full paths", async () => {
  const { Parser, Language } = (await import("web-tree-sitter")) as unknown as {
    Parser: (new () => {
      setLanguage(l: unknown): void;
      parse(s: string): { rootNode: { descendantsOfType(t: string): unknown[] } };
    }) & { init(): Promise<void> };
    Language: { load(b: Uint8Array): Promise<unknown> };
  };
  const { readFileSync } = await import("node:fs");
  const { createRequire } = await import("node:module");
  await Parser.init();
  const parser = new Parser();
  parser.setLanguage(
    await Language.load(
      new Uint8Array(
        readFileSync(
          createRequire(import.meta.url).resolve("tree-sitter-rust/tree-sitter-rust.wasm"),
        ),
      ),
    ),
  );
  const decl = parser
    .parse("use crate::a::{b::C, d as e, self, f::*};")
    .rootNode.descendantsOfType("use_declaration")[0] as { childForFieldName(n: string): unknown };
  expect(
    flattenUse(decl.childForFieldName("argument") as Parameters<typeof flattenUse>[0]).map(
      (u) => `${u.segments.join("::")}${u.wildcard ? "::*" : ""}`,
    ),
  ).toEqual(["crate::a::b::C", "crate::a::d", "crate::a", "crate::a::f::*"]);
});
