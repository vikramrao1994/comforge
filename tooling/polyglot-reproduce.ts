/**
 * Reproduces issue #122's three defects on the sanitized fixture
 * (`tests/validation/fixtures/adoption-regression`) with a given `comforge` CLI, and prints
 * each command's exit status, outcome, reasons and findings as JSON.
 *
 *   bun tooling/polyglot-reproduce.ts --cli harness/node_modules/@comforge/cli/dist/cli.js   # published
 *   bun tooling/polyglot-reproduce.ts --cli packages/cli/src/cli.ts                          # candidate
 *
 * Policies: `comforge.architecture.unconfigured.json` (require go, analyzers {}); the
 * `package-level` policy below, the closest the published 0.5.0 rules can express (it restricts
 * whole packages: `os`, `net`, `std::net`, `std::process`); and the fixture's own policy, which
 * uses the candidate's `symbol-usage` rule (a published CLI refuses it: exit 2). Maintainer tooling.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const ROOT = path.resolve(import.meta.dir, "..");
const cli = path.resolve(ROOT, arg("--cli") ?? "packages/cli/src/cli.ts");
const dir = mkdtempSync(path.join(tmpdir(), "comforge-reproduce-"));
cpSync(path.join(ROOT, "tests/validation/fixtures/adoption-regression"), dir, { recursive: true });
writeFileSync(
  path.join(dir, "comforge.architecture.package-level.json"),
  JSON.stringify({
    schema: "comforge-architecture-policy/v1",
    analyzers: { go: {}, rust: { workspace: "crates/engine" } },
    coverage: { require: ["go", "rust"] },
    domains: [
      { id: "kernel", root: "internal/kernel", description: "kernel" },
      { id: "hostparse", root: "internal/hostparse", description: "host parsing" },
      { id: "engine", root: "crates/engine", description: "engine" },
    ],
    rules: [
      {
        id: "kernel-no-os",
        type: "restricted-dependency",
        severity: "error",
        from: ["internal/kernel/**"],
        packages: ["os"],
      },
      {
        id: "hostparse-no-net",
        type: "restricted-dependency",
        severity: "error",
        from: ["internal/hostparse/**"],
        packages: ["net"],
      },
      {
        id: "engine-no-io",
        type: "restricted-dependency",
        severity: "error",
        from: ["crates/engine/**"],
        packages: ["std::net", "std::process"],
      },
    ],
  }),
);
spawnSync("git", ["init", "-q"], { cwd: dir });

const runs = [
  ["architecture", "validate", "--json", "--policy", "comforge.architecture.unconfigured.json"],
  ["architecture", "validate", "--json", "--policy", "comforge.architecture.package-level.json"],
  ["architecture", "validate", "--json", "--policy", "comforge.architecture.json"],
].map((args) => {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8" });
  let report: {
    outcome?: string;
    reasons?: string[];
    findings?: { rule: string; path?: string; line?: number; message: string }[];
  } = {};
  try {
    report = JSON.parse(r.stdout);
  } catch {}
  return {
    command: `comforge ${args.join(" ")}`,
    exit: r.status,
    outcome: report.outcome,
    reasons: report.reasons,
    findings: report.findings?.map(
      (f) => `${f.rule} ${f.path ?? ""}${f.line ? `:${f.line}` : ""} — ${f.message}`,
    ),
    ...(report.outcome === undefined && {
      output: (r.stdout + r.stderr).trim().split("\n").slice(0, 6),
    }),
  };
});
rmSync(dir, { recursive: true, force: true });
console.log(JSON.stringify({ cli: path.relative(ROOT, cli), runs }, null, 2));
