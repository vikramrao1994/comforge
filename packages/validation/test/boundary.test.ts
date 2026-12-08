import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";

// The package's dependency boundary: zod and Node built-ins only (plus yaml, for the security
// engine's workflow rule alone); no Bun API; no sibling package or repository tooling; the parsers
// (optional peers) reached only through `importOptional`, by a name held in a variable; processes
// only through argument vectors (Git, Cargo, the fixed scanner adapters), never a shell; and no
// write to the file system except the scanner module's private temporary directory.

const PACKAGE_ROOT = resolve(import.meta.dir, "..");
const SOURCE_ROOT = join(PACKAGE_ROOT, "src");
const transpiler = new Bun.Transpiler({ loader: "ts" });
const sourceFiles = (dir: string, prefix = ""): string[] =>
  readdirSync(dir).flatMap((entry) =>
    statSync(join(dir, entry)).isDirectory()
      ? sourceFiles(join(dir, entry), `${prefix}${entry}/`)
      : entry.endsWith(".ts")
        ? [`${prefix}${entry}`]
        : [],
  );
const files = sourceFiles(SOURCE_ROOT).map((name) => {
  const text = readFileSync(join(SOURCE_ROOT, name), "utf8");
  return {
    name,
    code: transpiler.transformSync(text),
    imports: transpiler.scanImports(text).map((e) => e.path),
  };
});
const ALLOWED_BUILTINS = new Set([
  "node:child_process",
  "node:crypto",
  "node:fs",
  "node:module",
  "node:path",
]);
const PEERS = ["ts-morph", "web-tree-sitter", "tree-sitter-rust", "tree-sitter-go"];
/** The one module that may use the OS temporary directory, and the one that may parse YAML. */
const SCANNERS = "security/scanners.ts";
const YAML_USER = "security/rules/workflows.ts";

describe("@comforge/validation dependency boundary", () => {
  test("has source files to check", () => {
    expect(files.map((f) => f.name)).toContain("architecture.ts");
  });

  test("the manifest depends on zod and yaml only; parsers are optional peers", () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8"));
    expect(Object.keys(manifest.dependencies)).toEqual(["yaml", "zod"]);
    expect(Object.keys(manifest.peerDependencies).sort()).toEqual([...PEERS].sort());
  });

  test.each(
    files.map((f) => f.name),
  )("%s imports only zod, allowed built-ins and its own modules", (name) => {
    const file = files.find((f) => f.name === name);
    if (!file) throw new Error(name);
    for (const spec of file.imports) {
      const ok =
        spec === "zod" ||
        (spec === "yaml" && name === YAML_USER) ||
        (spec === "node:os" && name === SCANNERS) ||
        ALLOWED_BUILTINS.has(spec) ||
        // A relative import that stays inside src/ (the security engine reaches shared modules).
        (spec.startsWith(".") &&
          !posix.normalize(posix.join(posix.dirname(name), spec)).startsWith(".."));
      expect(ok ? "ok" : spec).toBe("ok");
    }
    expect(file.code).not.toMatch(/\bBun\./);
    for (const peer of PEERS) expect(file.imports).not.toContain(peer);
  });

  test("only repository.ts and rust.ts start processes, as argument vectors", () => {
    const spawning = files
      .filter((f) => f.imports.includes("node:child_process"))
      .map((f) => f.name)
      .sort();
    expect(spawning).toEqual(["repository.ts", "rust.ts", SCANNERS]);
    for (const f of files) {
      // A bare exec* call (not RegExp.prototype.exec), and only spawnSync from child_process.
      expect(f.code).not.toMatch(/(?<![.\w])(exec|execSync|execFile|execFileSync|spawn)\s*\(/);
      expect(f.code).not.toMatch(/shell\s*:\s*true/);
      const named = /import\s*\{([^}]*)\}\s*from\s*["']node:child_process["']/.exec(f.code)?.[1];
      if (named !== undefined)
        expect(
          named
            .split(",")
            .map((n) => n.trim())
            .filter(Boolean),
        ).toEqual(["spawnSync"]);
    }
  });

  test("nothing writes to the file system, except scanners into their own temporary directory", () => {
    for (const f of files.filter((f) => f.name !== SCANNERS))
      expect(
        `${f.name}: ${/\b(writeFile|appendFile|mkdir|rm|rmdir|unlink|rename|copyFile|symlink|truncate|createWriteStream)(Sync)?\s*\(/.test(f.code)}`,
      ).toBe(`${f.name}: false`);
  });

  test("the scanner module writes only under a directory it creates with mkdtemp and removes", () => {
    const code = files.find((f) => f.name === SCANNERS)?.code ?? "";
    expect(code).toMatch(/mkdtempSync\(/);
    expect(code).toMatch(/rmSync\(scratch, \{ recursive: true, force: true \}\)/);
    expect(code).toMatch(/shell: false/);
  });

  test("source files are named in the package", () => {
    expect(files.every((f) => relative(SOURCE_ROOT, join(SOURCE_ROOT, f.name)) === f.name)).toBe(
      true,
    );
  });
});
