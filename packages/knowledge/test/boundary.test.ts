import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

// The package's dependency boundary: it imports no SQLite module outside the runtime opener,
// no Bun API, no network client, reads the environment only to give child `git` processes a
// clean one, and depends on no sibling package or repository tooling.

const PACKAGE_ROOT = resolve(import.meta.dir, "..");
const SOURCE_ROOT = join(PACKAGE_ROOT, "src");
const transpiler = new Bun.Transpiler({ loader: "ts" });

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(join(dir, entry.name))
      : entry.name.endsWith(".ts")
        ? [join(dir, entry.name)]
        : [],
  );
}

const files = sourceFiles(SOURCE_ROOT).map((file) => {
  const text = readFileSync(file, "utf8");
  return {
    name: relative(SOURCE_ROOT, file),
    dir: dirname(file),
    text,
    // Comments are gone after transpiling, so a rule is tested against code, not prose.
    code: transpiler.transformSync(text),
    imports: transpiler.scanImports(text).map((entry) => entry.path),
  };
});

const ALLOWED_ENV_READERS = new Set(["gitEnvironment.ts", "repository.ts", "bundle.ts"]);
const ALLOWED_BUILTINS = new Set([
  "node:child_process",
  "node:crypto",
  "node:fs",
  "node:os",
  "node:path",
]);

describe("@comforge/knowledge dependency boundary", () => {
  test("has source files to check", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files.map((f) => f.name)).toContain("runtime.ts");
  });

  test("the manifest depends on zod only", () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8"));
    expect(Object.keys(manifest.dependencies ?? {})).toEqual(["zod"]);
    expect(manifest.peerDependencies).toBeUndefined();
  });

  test.each(files.map((f) => f.name))("%s imports no Bun API and no Bun global", (name) => {
    const file = files.find((f) => f.name === name);
    if (!file) throw new Error(name);
    expect(file.imports.filter((p) => p === "bun" || p.startsWith("bun:"))).toEqual([]);
    expect(file.code).not.toMatch(/\bBun\./);
    expect(file.code).not.toMatch(/typeof Bun\b|globalThis\.Bun\b/);
  });

  test("only runtime.ts names a built-in SQLite driver, and only as a string it resolves at run time", () => {
    for (const file of files) {
      const names = /["'`](?:node|bun):sqlite["'`]/.test(file.code);
      expect({ file: file.name, names }).toEqual({
        file: file.name,
        names: file.name === "runtime.ts",
      });
      expect(file.imports.filter((p) => /sqlite/.test(p) && !p.startsWith("."))).toEqual([]);
    }
  });

  test("nothing reaches the network", () => {
    for (const file of files) {
      expect({ file: file.name, fetch: /\bfetch\(/.test(file.code) }).toEqual({
        file: file.name,
        fetch: false,
      });
      expect(file.imports.filter((p) => /^node:(?:http|https|net|tls|dgram|dns)/.test(p))).toEqual(
        [],
      );
      expect(file.code).not.toMatch(/\bWebSocket\b|\bXMLHttpRequest\b/);
    }
  });

  test("process.env is read only where a child git process's environment is built", () => {
    for (const file of files) {
      const reads = /\bprocess\.env\b/.test(file.code);
      expect({ file: file.name, reads: reads && !ALLOWED_ENV_READERS.has(file.name) }).toEqual({
        file: file.name,
        reads: false,
      });
    }
  });

  test("imports are the package's own files, zod, or an allowed Node built-in", () => {
    for (const file of files) {
      for (const specifier of file.imports) {
        if (specifier.startsWith(".")) {
          expect({ file: file.name, specifier, ok: specifier.endsWith(".ts") }).toEqual({
            file: file.name,
            specifier,
            ok: true,
          });
          const target = resolve(file.dir, specifier);
          expect({
            file: file.name,
            specifier,
            inside: target.startsWith(`${SOURCE_ROOT}/`),
          }).toEqual({
            file: file.name,
            specifier,
            inside: true,
          });
        } else {
          expect({
            file: file.name,
            specifier,
            ok: specifier === "zod" || ALLOWED_BUILTINS.has(specifier),
          }).toEqual({ file: file.name, specifier, ok: true });
        }
      }
    }
  });

  test("no sibling @comforge package is imported", () => {
    for (const file of files)
      expect(file.imports.filter((p) => p.startsWith("@comforge/"))).toEqual([]);
  });

  test("nothing is imported from tooling, tests or harness", () => {
    const forbidden = /(?:^|\/)(?:tooling|tests?|harness)(?:\/|$)/;
    for (const file of files) {
      expect(file.imports.filter((p) => forbidden.test(p))).toEqual([]);
      expect(file.imports.filter((p) => /\/test(?:\/|$)|\.test\./.test(p))).toEqual([]);
    }
  });

  test("no dynamic import except the runtime opener's resolved driver", () => {
    for (const file of files) {
      const dynamic = /\bimport\(/.test(file.code);
      expect({ file: file.name, dynamic }).toEqual({
        file: file.name,
        dynamic: file.name === "runtime.ts",
      });
      expect(file.code).not.toMatch(/\brequire\(/);
    }
  });
});
