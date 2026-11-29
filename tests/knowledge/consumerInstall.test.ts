import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { packDistribution } from "../../tooling/release/pack";

// The independent example consumer of @comforge/knowledge against the built distribution
// tarball, as a consumer installs it: a fresh directory whose node_modules holds the tarball's
// contents, its one dependency (zod) and @types/node for the type check. The example is the
// package's runtime-matrix gate and runs under Node and under Bun. KNOWLEDGE_TEST_RUNTIMES
// (comma-separated executables, for example several Node binaries) replaces `node,bun`.

const REPO = path.resolve(import.meta.dir, "../..");
const EXAMPLE = path.join(REPO, "examples", "knowledge-consumer");
const RUNTIMES = (process.env.KNOWLEDGE_TEST_RUNTIMES ?? "node,bun").split(",").filter(Boolean);
const kind = (runtime: string) => (path.basename(runtime).startsWith("bun") ? "bun" : "node");
let work: string;
let consumer: string;
let installed: string;
let packed: { tarball: string; files: string[] };
const digests: { runtime: string; logical: string; identical: boolean }[] = [];

beforeAll(() => {
  work = mkdtempSync(path.join(tmpdir(), "comforge-knowledge-consumer-"));
  packed = packDistribution(path.join(work, "pack"), path.join(REPO, "packages", "knowledge"));
  consumer = path.join(work, "consumer");
  cpSync(EXAMPLE, consumer, { recursive: true });
  const modules = path.join(consumer, "node_modules");
  installed = path.join(modules, "@comforge", "knowledge");
  mkdirSync(installed, { recursive: true });
  const untar = spawnSync("tar", ["-xzf", packed.tarball, "-C", installed, "--strip-components=1"], {
    encoding: "utf8",
  });
  if (untar.status !== 0) throw new Error(untar.stderr);
  for (const dep of ["zod", "@types/node", "undici-types"])
    cpSync(path.join(REPO, "node_modules", dep), path.join(modules, dep), {
      recursive: true,
      dereference: true,
    });
}, 180_000);

afterAll(() => rmSync(work, { recursive: true, force: true }));

/** stderr without Node's notice that node:sqlite is experimental (Node 22 and 24). */
const quiet = (err: string) =>
  err
    .split("\n")
    .filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l))
    .join("\n");

describe("@comforge/knowledge installed from its distribution tarball", () => {
  test("the tarball ships the manifest, compiled dist with declarations, README and llms.txt only", () => {
    const files = packed.files.map((f) => f.replace(/^package\//, ""));
    expect(files.filter((f) => !f.startsWith("dist/")).sort()).toEqual(["README.md", "llms.txt", "package.json"]);
    for (const module of ["index", "bundle", "runtime", "sqlite", "semantic/index"])
      for (const ext of [".js", ".d.ts"]) expect(files).toContain(`dist/${module}${ext}`);
    expect(files.some((f) => f.startsWith("src/") || f.startsWith("test/"))).toBe(false);
  });

  test("the manifest has one dependency (zod) and exactly five entry points", () => {
    const manifest = JSON.parse(readFileSync(path.join(installed, "package.json"), "utf8"));
    expect(Object.keys(manifest.dependencies)).toEqual(["zod"]);
    expect(Object.keys(manifest.exports).sort()).toEqual([".", "./bundle", "./package.json", "./runtime", "./semantic", "./sqlite"]);
    expect(manifest.exports["./semantic"]).toEqual({
      types: "./dist/semantic/index.d.ts",
      default: "./dist/semantic/index.js",
    });
    expect(manifest.exports["."]).toEqual({
      types: "./dist/index.d.ts",
      default: "./dist/index.js",
    });
  });

  test("nothing private ships and no SQLite driver is imported outside dist/runtime.js", () => {
    const shipped = packed.files.map((f) => f.replace(/^package\//, ""));
    const text = shipped.map((f) => readFileSync(path.join(installed, f), "utf8")).join("\n");
    for (const pattern of [/vikramrao1994\/portfolio/, /@\/lib\//, /engineering-gateway/, /\/Users\//, /gh[pousr]_[A-Za-z0-9]{20,}/])
      expect(pattern.test(text)).toBe(false);
    // An import statement of a driver: static, dynamic with a literal, or require. The dynamic
    // specifier in runtime.js is chosen through a variable, so it is never one of these.
    const driverImport = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["'](?:bun|node):sqlite["']/;
    for (const file of shipped.filter((f) => /\.(js|d\.ts)$/.test(f) && f !== "dist/runtime.js"))
      expect(`${file}:${driverImport.test(readFileSync(path.join(installed, file), "utf8"))}`).toBe(`${file}:false`);
    const runtime = readFileSync(path.join(installed, "dist", "runtime.js"), "utf8");
    expect(runtime.includes("bun:sqlite") && runtime.includes("node:sqlite")).toBe(true);
  });

  test("the example type-checks against the shipped declarations", () => {
    const r = spawnSync(path.join(REPO, "node_modules", ".bin", "tsc"), ["-p", "tsconfig.json"], {
      cwd: consumer,
      encoding: "utf8",
    });
    expect(`${r.stdout}${r.stderr}`.trim()).toBe("");
    expect(r.status).toBe(0);
  }, 120_000);

  test.each(RUNTIMES)("every check passes under %s", (runtime) => {
    const started = performance.now();
    const r = spawnSync(runtime, ["src/main.ts"], {
      cwd: consumer,
      encoding: "utf8",
      env: {
        NODE_ENV: "test",
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        TMPDIR: process.env.TMPDIR ?? "",
      },
    });
    expect(quiet(r.stderr)).toBe("");
    const lines = r.stdout.split("\n");
    const summary = lines.find((l) => l.startsWith("knowledge-consumer: "));
    const match = /^knowledge-consumer: (\d+) checks passed on (node|bun) /.exec(summary ?? "");
    expect(match?.[2]).toBe(kind(runtime));
    expect(Number(match?.[1])).toBeGreaterThanOrEqual(150);
    expect(lines.filter((l) => l.startsWith("ok  ")).length).toBe(Number(match?.[1]));
    expect(lines.some((l) => /^FAIL/.test(l))).toBe(false);
    const logical = /^info {2}bundle logicalDigest=([0-9a-f]{64})$/m.exec(r.stdout)?.[1] ?? "";
    const identical = /identical=true$/m.test(r.stdout);
    digests.push({ runtime, logical, identical });
    console.log(
      `packed consumer: ${summary} (${Math.round(performance.now() - started)} ms, ` +
        `bundle logicalDigest ${logical.slice(0, 12)}, repeat build byte-identical: ${identical})`,
    );
    expect(r.status).toBe(0);
  }, 180_000);

  test("the logical digest of one revision is equal across runtimes", () => {
    expect(digests.length).toBe(RUNTIMES.length);
    for (const d of digests) expect(d.logical).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(digests.map((d) => d.logical)).size).toBe(1);
  });

  test("the example imports only the package, Node built-ins and nothing of any other project", () => {
    const source = readFileSync(path.join(EXAMPLE, "src", "main.ts"), "utf8");
    const specifiers = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1] as string);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers)
      expect(/^(@comforge\/knowledge(\/(bundle|runtime|semantic|sqlite))?|node:[a-z_/]+)$/.test(specifier) ? "ok" : specifier).toBe("ok");
    expect(/\bBun\.[a-z]|["']bun:/.test(source)).toBe(false);
    expect(/portfolio/i.test(source)).toBe(false);
  });
});
