/**
 * `bun run desktop:check [--all]` — the desktop application's checks, as one validation command
 * of the lifecycle (comforge.config.json): type checks, the engine and window tests, rustfmt,
 * clippy and the native tests, with the bundled engine and the window staged first (Tauri's build
 * script requires both).
 *
 * Affected execution reuses the CI impact router (tooling/ci/impact.ts): the checks run when the
 * desktop job would run for the change from the merge base with `origin/main` to `HEAD` (a desktop
 * path, a website input it reads, or a broad change), or with `--all`. When the range cannot be
 * established, the router runs everything, and so does this. Not affected is reported, never
 * silent.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { classify } from "./ci/impact.ts";

const REPO = path.resolve(import.meta.dir, "..");
const DESKTOP = path.join(REPO, "apps/desktop");
const NATIVE = path.join(DESKTOP, "src-tauri");

function git(args: string[]): string {
  const r = spawnSync("git", args, { cwd: REPO, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

function affected(): { run: boolean; reason: string } {
  if (process.argv.includes("--all")) return { run: true, reason: "--all" };
  const base = git(["rev-parse", "--verify", "-q", "origin/main"]);
  const head = git(["rev-parse", "HEAD"]);
  const decision = classify(REPO, { event: "pull_request", before: base, after: head });
  return decision.jobs.desktop;
}

const steps: { name: string; cwd: string; run: string[] }[] = [
  { name: "install (frozen)", cwd: DESKTOP, run: ["bun", "install", "--frozen-lockfile"] },
  {
    name: "types (engine bridge, window, scripts)",
    cwd: DESKTOP,
    run: ["bun", "run", "check:types"],
  },
  { name: "engine bridge and window tests", cwd: DESKTOP, run: ["bun", "run", "test"] },
  { name: "stage the bundled engine", cwd: DESKTOP, run: ["bun", "run", "engine:build"] },
  { name: "build the window", cwd: DESKTOP, run: ["bun", "run", "ui:build"] },
  { name: "rustfmt", cwd: NATIVE, run: ["cargo", "fmt", "--check"] },
  {
    name: "clippy (warnings are errors)",
    cwd: NATIVE,
    run: ["cargo", "clippy", "--locked", "--all-targets", "--", "-D", "warnings"],
  },
  { name: "native tests", cwd: NATIVE, run: ["cargo", "test", "--locked"] },
];

const decision = affected();
if (!decision.run) {
  console.log(
    `desktop:check skipped — the desktop is not affected (${decision.reason}); --all runs it anyway`,
  );
  process.exit(0);
}
console.log(`desktop:check — ${decision.reason}`);
if (!existsSync(path.join(DESKTOP, "package.json"))) {
  console.error("desktop:check: apps/desktop is missing");
  process.exit(1);
}
for (const step of steps) {
  const started = Date.now();
  const [program, ...args] = step.run as [string, ...string[]];
  const r = spawnSync(program, args, { cwd: step.cwd, stdio: "inherit" });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (r.status !== 0) {
    console.error(
      `desktop:check failed at: ${step.name} (exit ${r.status ?? r.signal}, ${seconds} s)`,
    );
    process.exit(1);
  }
  console.log(`desktop:check ✓ ${step.name} (${seconds} s)`);
}
console.log("desktop:check passed");
