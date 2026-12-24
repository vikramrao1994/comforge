/**
 * Stages the bundled engine for packaging: the engine sources, a production install of the
 * exact published packages from this app's lockfile (install scripts off), the pinned runtime,
 * and an integrity manifest of every staged file. The native build embeds the manifest's digest;
 * a packaged app refuses an engine tree that differs from it.
 *
 *   bun scripts/build-engine.ts [--target <rust target triple>]
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dir, "..");
const stage = path.join(root, "src-tauri", "resources", "engine");
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const pinnedRuntime: string = manifest.comforge.runtime;

function run(command: string, args: string[], cwd: string): string {
  const r = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${r.stdout}${r.stderr}`);
  return r.stdout.trim();
}

const targetFlag = process.argv.indexOf("--target");
const target = targetFlag > 0 ? String(process.argv[targetFlag + 1]) : (/host: (\S+)/.exec(run("rustc", ["-vV"], root))?.[1] ?? "");
if (!/^[a-z0-9_]+-[a-z0-9_]+-[a-z0-9_-]+$/.test(target)) throw new Error(`not a target triple: ${target}`);

// The runtime that ships is the pinned one, and it is the one running this script.
if (Bun.version !== pinnedRuntime) throw new Error(`this build pins bun ${pinnedRuntime}; it is running under bun ${Bun.version}`);
const hostArch = process.arch === "arm64" ? "aarch64" : "x86_64";
if (!target.startsWith(hostArch)) throw new Error(`the runtime is copied from this machine (${hostArch}); build ${target} on a matching runner`);

rmSync(stage, { recursive: true, force: true });
mkdirSync(path.join(stage, "engine"), { recursive: true });
for (const file of readdirSync(path.join(root, "engine")))
  if (file.endsWith(".ts")) copyFileSync(path.join(root, "engine", file), path.join(stage, "engine", file));
copyFileSync(path.join(root, "package.json"), path.join(stage, "package.json"));
copyFileSync(path.join(root, "bun.lock"), path.join(stage, "bun.lock"));
run(process.execPath, ["install", "--production", "--frozen-lockfile", "--ignore-scripts"], stage);

// The analyzers read a grammar's WebAssembly only (`<package>/<package>.wasm`). Its prebuilt native
// add-ons, for six platforms, and its C sources are never loaded, so they are not shipped or signed.
for (const name of Object.keys(manifest.dependencies).filter((n) => n.startsWith("tree-sitter-"))) {
  const dir = path.join(stage, "node_modules", name);
  const kept = new Set(["package.json", "LICENSE", `${name}.wasm`]);
  for (const entry of readdirSync(dir)) if (!kept.has(entry)) rmSync(path.join(dir, entry), { recursive: true, force: true });
  for (const entry of kept) if (!existsSync(path.join(dir, entry))) throw new Error(`${name} has no ${entry}`);
}

// Executable shims are links; the engine imports packages, it never runs a shim.
const files: Record<string, string> = {};
function walk(dir: string) {
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const stat = lstatSync(full);
    if (name === ".bin" || stat.isSymbolicLink()) {
      rmSync(full, { recursive: true, force: true });
      continue;
    }
    if (stat.isDirectory()) walk(full);
    else if (name.endsWith(".node")) throw new Error(`${full} is a native add-on, which this engine does not ship`);
    else if (stat.isFile()) files[path.relative(stage, full).split(path.sep).join("/")] = createHash("sha256").update(readFileSync(full)).digest("hex");
    else throw new Error(`${full} is not a regular file`);
  }
}
walk(stage);

const installed = (name: string): string => JSON.parse(readFileSync(path.join(stage, "node_modules", name, "package.json"), "utf8")).version;
const packages = Object.fromEntries(Object.keys(manifest.dependencies).map((name) => [name, installed(name)]));
for (const [name, version] of Object.entries(packages))
  if (manifest.dependencies[name] !== version) throw new Error(`${name} installed as ${version}, but the manifest pins ${manifest.dependencies[name]}`);

const integrity = { schema: "comforge-desktop-engine-integrity/v1", desktop: manifest.version, runtime: `bun ${pinnedRuntime}`, target, packages, files };
const text = `${JSON.stringify(integrity, null, 1)}\n`;
writeFileSync(path.join(stage, "integrity.json"), text);

const binaries = path.join(root, "src-tauri", "binaries");
mkdirSync(binaries, { recursive: true });
const runtime = path.join(binaries, `comforge-runtime-${target}`);
cpSync(process.execPath, runtime, { dereference: true });
chmodSync(runtime, 0o755);
if (!existsSync(runtime)) throw new Error("the runtime was not staged");

process.stdout.write(
  `${JSON.stringify({ target, runtime: `bun ${pinnedRuntime}`, packages, files: Object.keys(files).length, integrity: createHash("sha256").update(text).digest("hex") }, null, 2)}\n`,
);
