import { afterAll, describe, expect, test } from "bun:test";
import type { GraphEdge } from "../src/graph.ts";
import { createTypeScriptAnalyzer, parseJsonc } from "../src/typescript.ts";
import { fixture, TS_OPTIONS } from "./fixtures.ts";

const fx = fixture({
  "tsconfig.json": `{
    // comments and trailing commas, as real tsconfig files have
    "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"], "#cfg": ["./src/config.ts"], }, },
  }`,
  "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
  "packages/lib/package.json": JSON.stringify({
    name: "@scope/lib",
    exports: { ".": "./src/index.ts", "./util": { import: "./src/util.ts" } },
  }),
  "packages/lib/src/index.ts": "export const lib = 1;\n",
  "packages/lib/src/util.ts": "export const util = 1;\n",
  "src/config.ts": "export const config = 1;\n",
  "src/a.ts": "export const a = 1; export type A = number;\n",
  "src/b.ts": "export default function b() {}\nexport type B = string;\n",
  "src/styles.module.css": ".x{}\n",
  "src/data.json": "{}\n",
  "src/dir/index.ts": "export const dir = 1;\n",
  "src/js-target.ts": "export const jsTarget = 1;\n",
  "src/main.tsx": [
    'import { a } from "./a";',
    'import type { A } from "./a";',
    'import { type A as A2 } from "./a";',
    'import b, { type B } from "./b";',
    'import "./dir";',
    'import styles from "./styles.module.css";',
    'import data from "./data.json";',
    'import { jsTarget } from "./js-target.js";',
    'import { config } from "#cfg";',
    'import { lib } from "@scope/lib";',
    'import { util } from "@scope/lib/util";',
    'import { missing } from "@scope/lib/missing";',
    'import React from "react";',
    'import { readFileSync } from "node:fs";',
    'import { gone } from "./gone";',
    'import { escape } from "../../outside";',
    'export * from "./a";',
    'export type { B as B2 } from "./b";',
    'const { a: lazy } = await import("@/a");',
    'const name = "sharp";',
    "const alias = name;",
    "await import(/* webpackIgnore: true */ alias);",
    "await import(`./a`);",
    "await import(computeIt());",
    'const { dir } = require("./dir");',
    "export const ui = <div>{a}{b}{styles}{data}{jsTarget}{config}{lib}{util}{lazy}{dir}</div>;",
    'export const photos = "photos/123/x.jpg";',
    `export const tpl = \`photos/\${a}\`;`,
  ].join("\n"),
  "src/broken.ts": "export const = ;\n",
});
afterAll(() => fx.cleanup());

const analyze = async (
  files: string[],
  request: { literalPrefixes?: string[]; annotations?: boolean } = {},
) => {
  const analyzer = await createTypeScriptAnalyzer({ ...TS_OPTIONS, tsconfig: "tsconfig.json" });
  return analyzer.analyze({ repo: fx.repo(), files, ...request });
};

describe("TypeScript analyzer", async () => {
  const graph = await analyze(["src/main.tsx", "src/broken.ts", "src/missing-file.ts"], {
    literalPrefixes: ["photos/"],
    annotations: true,
  });
  const edge = (specifier: string, relation?: GraphEdge["relation"]): GraphEdge => {
    const found = graph.edges.find(
      (e) =>
        e.from === "src/main.tsx" &&
        e.specifier === specifier &&
        (!relation || e.relation === relation),
    );
    if (!found) throw new Error(`no edge for ${specifier}`);
    return found;
  };

  test("type-only imports: whole clause and every named specifier", () => {
    expect(
      graph.edges
        .filter((e) => e.specifier === "./a" && e.relation === "import")
        .map((e) => e.kind),
    ).toEqual(["runtime", "type", "type"]);
  });

  test("a default import mixed with a type-only specifier is a runtime edge", () => {
    expect(edge("./b", "import").kind).toBe("runtime");
  });

  test("re-exports keep their own kind", () => {
    expect(edge("./a", "reexport").kind).toBe("runtime");
    expect(edge("./b", "reexport").kind).toBe("type");
  });

  test("resolution: index files, assets, .js to .ts, tsconfig paths, workspaces", () => {
    expect(edge("./dir", "import").to).toBe("src/dir/index.ts");
    expect(edge("./styles.module.css").to).toBe("src/styles.module.css");
    expect(edge("./data.json").to).toBe("src/data.json");
    expect(edge("./js-target.js").to).toBe("src/js-target.ts");
    expect(edge("#cfg").to).toBe("src/config.ts");
    expect(edge("@scope/lib").to).toBe("packages/lib/src/index.ts");
    expect(edge("@scope/lib/util").to).toBe("packages/lib/src/util.ts");
  });

  test("unresolved and external are reported, never dropped", () => {
    expect(edge("./gone").resolution).toBe("unresolved");
    expect(edge("../../outside").resolution).toBe("unresolved");
    expect(edge("@scope/lib/missing").resolution).toBe("unresolved");
    expect(edge("react").resolution).toBe("external");
    expect(edge("node:fs").resolution).toBe("external");
  });

  test("dynamic imports, constant chains, require, and computed specifiers", () => {
    const lazy = edge("@/a", "dynamic-import");
    expect([lazy.kind, lazy.to, lazy.names]).toEqual(["dynamic", "src/a.ts", ["a"]]);
    expect(edge("sharp", "dynamic-import").resolution).toBe("external");
    expect(edge("./dir", "require")).toMatchObject({
      kind: "runtime",
      to: "src/dir/index.ts",
      names: ["dir"],
    });
    expect(graph.edges.filter((e) => e.resolution === "unsupported").map((e) => e.line)).toEqual([
      23, 24,
    ]);
  });

  test("imported names are recorded for symbol rules", () => {
    expect(edge("./b", "import").names).toEqual(["default", "B"]);
  });

  test("bundler-ignore annotations resolve the specifier through a constant chain", () => {
    expect(graph.annotations).toEqual([
      {
        analyzer: "typescript",
        path: "src/main.tsx",
        line: 22,
        kind: "bundler-ignore-import",
        detail: "via:alias",
        specifier: "sharp",
      },
    ]);
  });

  test("string literals are collected only for requested prefixes", () => {
    expect(graph.literals?.map((l) => [l.line, l.value])).toEqual([
      [27, "photos/123/x.jpg"],
      [28, "photos/"],
    ]);
  });

  test("syntax errors and unreadable files are coverage gaps, not silence", () => {
    expect(graph.files.find((f) => f.path === "src/broken.ts")?.parsed).toBe(false);
    expect(graph.files.find((f) => f.path === "src/missing-file.ts")?.parsed).toBe(false);
    expect(graph.diagnostics.map((d) => [d.path, d.kind])).toEqual([
      ["src/broken.ts", "parse-error"],
      ["src/missing-file.ts", "read-error"],
    ]);
    expect(graph.analyzers[0]?.status).toBe("partial");
  });

  test("output is deterministic", async () => {
    const again = await analyze(["src/main.tsx", "src/broken.ts", "src/missing-file.ts"], {
      literalPrefixes: ["photos/"],
      annotations: true,
    });
    expect(again).toEqual(graph);
  });
});

test("tsconfig JSON with comments and trailing commas parses without evaluation", () => {
  expect(parseJsonc('{ "a": "//not a comment", /* c */ "b": [1, 2,], }')).toEqual({
    a: "//not a comment",
    b: [1, 2],
  });
});
