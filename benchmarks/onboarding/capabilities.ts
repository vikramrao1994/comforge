/**
 * Cost: none — synthetic repositories in a temporary folder; no model, no network
 *
 *   bun benchmarks/onboarding/capabilities.ts [--fixtures FILE] [--out FILE]
 *
 * What a setup plan decides for each capability, against labels that an independent agent wrote from the
 * documentation alone (issue #241, R1). A label is null where the documentation did not decide it; those
 * are counted apart and never as right.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { main } from "../../packages/cli/src/cli.ts";
import { type Runtime, spawnRun } from "../../packages/cli/src/runtime.ts";

const arg = (n: string, fallback?: string) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const file = arg("--fixtures", path.join(import.meta.dir, "capabilities-2.json")) as string;
interface Fixture {
  id: string;
  describes: string;
  files: Record<string, string>;
  symlinks: Record<string, string>;
  git: { branch: string; remote: string | null; commit: boolean };
  profile: string;
  agents: string[] | null;
  capabilities: string[];
  expect: Record<string, string | null>;
  recommended: string | null;
}
const { fixtures } = JSON.parse(readFileSync(file, "utf8")) as { fixtures: Fixture[] };
const scratch = mkdtempSync(path.join(tmpdir(), "comforge-capabilities-"));
const env = {
  PATH: process.env.PATH ?? "",
  HOME: scratch,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "b",
  GIT_AUTHOR_EMAIL: "b@example.invalid",
  GIT_COMMITTER_NAME: "b",
  GIT_COMMITTER_EMAIL: "b@example.invalid",
};
const AREAS = ["validation", "architecture", "hygiene", "security", "agent-skills", "mcp"];
/** What stands for a capability with several files: what stops it first, then what is written. */
const ORDER = ["conflict", "add", "suggest", "keep"];

const rows: { fixture: string; capability: string; expected: string | null; got: string }[] = [];
try {
  for (const f of fixtures) {
    const dir = path.join(scratch, f.id, "widgets");
    mkdirSync(dir, { recursive: true });
    const git = (...args: string[]) => {
      const r = spawnRun("git", args, { cwd: dir, env });
      if (r.status !== 0) throw new Error(`${f.id}: git ${args[0]}: ${r.stderr}`);
    };
    git("init", "--quiet", "-b", f.git.branch);
    // `scp:HOST:PATH` stands for an SSH remote, whose real form reads like an e-mail address.
    if (f.git.remote) git("remote", "add", "origin", f.git.remote.replace(/^scp:/, "git\u0040"));
    // `{lib}`: Rust's usual file name, which the disclosure scan takes for a private path.
    for (const [given, text] of Object.entries(f.files)) {
      const name = given.replace("{lib}", "lib");
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    for (const [name, target] of Object.entries(f.symlinks ?? {})) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      symlinkSync(target, path.join(dir, name));
    }
    if (f.git.commit) {
      git("add", "-A");
      git("commit", "--quiet", "--allow-empty", "-m", "seed");
    }
    const rt: Runtime = { cwd: dir, env, now: Date.now, run: spawnRun };
    const run = async (...args: string[]) => {
      let out = "";
      const take = (t: string) => {
        out += t;
      };
      await main([...args, "--json"], rt, { out: take, err: take });
      return JSON.parse(out);
    };
    const plan = await run(
      "onboarding",
      "plan",
      "--profile",
      f.profile,
      ...(f.agents ? ["--agents", f.agents.join(",") || "none"] : []),
      ...(f.profile === "custom" ? ["--capabilities", f.capabilities.join(",")] : []),
    );
    const got = (capability: string): string => {
      if (plan.error) return `error:${plan.error}`;
      if (!plan.capabilities.includes(capability)) return "excluded";
      if (capability === "governed-delivery") return "included";
      const of = plan.operations.filter((o: { capability: string }) => o.capability === capability);
      const kinds = of.map((o: { kind: string }) => o.kind);
      return ORDER.find((k) => kinds.includes(k)) ?? "none";
    };
    for (const capability of [...AREAS, "governed-delivery"])
      rows.push({
        fixture: f.id,
        capability,
        expected: f.expect[capability] ?? null,
        got: got(capability),
      });
    const seen = await run("onboarding", "inspect");
    rows.push({
      fixture: f.id,
      capability: "recommended",
      expected: f.recommended,
      got: seen.recommendation?.profile ?? `error:${seen.error}`,
    });
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

const decided = rows.filter((r) => r.expected !== null);
const right = decided.filter((r) => r.expected === r.got);
const chosen = decided.filter((r) => r.expected !== "excluded" && r.capability !== "recommended");
const rate = (list: typeof rows, of: typeof rows) => ({
  right: list.length,
  of: of.length,
  rate: of.length ? Math.round((1000 * list.length) / of.length) / 1000 : null,
});
const summary = {
  schema: "comforge-capability-selection-result/v1",
  fixtures: fixtures.length,
  all: rate(right, decided),
  withoutExclusions: rate(
    chosen.filter((r) => r.expected === r.got),
    chosen,
  ),
  notDecidedByTheDocumentation: rows.filter((r) => r.expected === null),
  different: decided.filter((r) => r.expected !== r.got),
};
const out = arg("--out");
if (out) writeFileSync(out, `${JSON.stringify(summary, null, 2)}\n`);
console.log(
  JSON.stringify({ all: summary.all, withoutExclusions: summary.withoutExclusions }),
  "\ndifferent:",
);
for (const r of summary.different)
  console.log(` ${r.fixture} ${r.capability}: labelled ${r.expected}, planned ${r.got}`);
