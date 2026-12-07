import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkExamples, importSpecifiers, regionProblems } from "../../tooling/docs/examples";

const ROOT = mkdtempSync(path.join(tmpdir(), "comforge-examples-test-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));
const VALIDATION = (await import("../../releases/baseline/validation/npm-pin.json")).version as string;

/** A well-formed example directory; `over` replaces files. */
function fixture(name: string, over: Record<string, string> = {}): string {
  const dir = mkdtempSync(path.join(ROOT, `${name}-`));
  const files: Record<string, string> = {
    "README.md": `# Examples\n\n| [${name}](${name}/) |\n`,
    [`${name}/package.json`]: JSON.stringify({
      name: `comforge-example-${name}`,
      private: true,
      type: "module",
      scripts: { start: "node src/main.ts" },
      dependencies: { "@comforge/validation": VALIDATION },
      devDependencies: { typescript: "5.9.3" },
    }),
    [`${name}/tsconfig.json`]: "{}",
    [`${name}/README.md`]: "# x\n",
    [`${name}/expected-output.txt`]: "ok\n",
    [`${name}/src/helper.ts`]: "export const x = 1;\n",
    [`${name}/src/main.ts`]: [
      'import { readFileSync } from "node:fs";',
      'import { runSecurity } from "@comforge/validation";',
      'import { explain } from "@comforge/validation/security";',
      'import { x } from "./helper.ts";',
      "// #region run",
      "console.log(readFileSync, runSecurity, explain, x);",
      "// #endregion run",
      "",
    ].join("\n"),
    ...over,
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

describe("the offline example check", () => {
  test("a well-formed example passes", () => {
    expect(checkExamples(fixture("good"))).toEqual([]);
  });
  test("an import of an internal path, a non-exported subpath or an undeclared package is refused", () => {
    const dir = fixture("bad", {
      "bad/src/main.ts": [
        'import { a } from "@comforge/validation/dist/security/engine.js";',
        'import { b } from "@comforge/core";',
        'import { c } from "lodash";',
        'import { d } from "../../outside.ts";',
        "",
      ].join("\n"),
    });
    const problems = checkExamples(dir).join("\n");
    expect(problems).toContain("is not a public export of @comforge/validation");
    expect(problems).toContain("imports @comforge/core, which package.json does not depend on");
    expect(problems).toContain('import "lodash" is neither node: nor @comforge/*');
    expect(problems).toContain("is not a file of this example's src/");
  });
  test("a range, an unreleased version and a non-Comforge runtime dependency are refused", () => {
    const manifest = (deps: Record<string, string>) =>
      JSON.stringify({ private: true, type: "module", scripts: { start: "node src/main.ts" }, dependencies: deps });
    const problems = checkExamples(fixture("pins", { "pins/package.json": manifest({ "@comforge/validation": "^0.4.0", "left-pad": "1.3.0" }) })).join("\n");
    expect(problems).toContain("must be pinned exactly");
    expect(problems).toContain("left-pad is neither a Comforge package nor a peer one declares");
    expect(checkExamples(fixture("future", { "future/package.json": manifest({ "@comforge/validation": "99.0.0" }) })).join("\n")).toContain(
      "is not the released version",
    );
  });
  test("a declared optional peer (ts-morph for @comforge/validation) is an allowed runtime dependency", () => {
    const dir = fixture("peer", {
      "peer/package.json": JSON.stringify({
        private: true,
        type: "module",
        scripts: { start: "node src/main.ts" },
        dependencies: { "@comforge/validation": VALIDATION, "ts-morph": "28.0.0" },
      }),
    });
    expect(checkExamples(dir)).toEqual([]);
  });
  test("missing files, an unlisted example and a machine path in the expected output are reported", () => {
    const dir = fixture("thin", { "README.md": "# Examples\n", "thin/expected-output.txt": "wrote /tmp/x/y\n" });
    rmSync(path.join(dir, "thin/tsconfig.json"));
    const problems = checkExamples(dir).join("\n");
    expect(problems).toContain("thin: tsconfig.json is missing");
    expect(problems).toContain("does not list thin");
    expect(problems).toContain("contains a machine path");
  });
});

describe("parsing", () => {
  test("import specifiers: static, re-export, side-effect and dynamic", () => {
    const src = 'import a from "a";\nimport type { B } from "b";\nexport { c } from "c";\nimport "d";\nconst e = await import("e");\n';
    expect(importSpecifiers(src).sort()).toEqual(["a", "b", "c", "d", "e"]);
  });
  test("regions must be balanced and unique", () => {
    expect(regionProblems("f.ts", "// #region a\n// #endregion a\n")).toEqual([]);
    expect(regionProblems("f.ts", "// #region a\n").join()).toContain("never closed");
    expect(regionProblems("f.ts", "// #endregion a\n").join()).toContain("no matching #region");
    expect(regionProblems("f.ts", "// #region a\n// #endregion a\n// #region a\n// #endregion a\n").join()).toContain("declared twice");
  });
});
