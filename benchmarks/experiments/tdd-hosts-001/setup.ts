/**
 * Cost: none to set up — local Git repositories and tarballs; no network, no credential. The real
 * host sessions run against it afterwards are model sessions and are billed by their host.
 *
 * `bun benchmarks/experiments/tdd-hosts-001/setup.ts --dir DIR [--superpowers SKILL_DIR]`
 *
 * Builds an isolated repository for checking the TDD policy in real Claude Code, Codex and OpenCode
 * sessions (PR #128 review, H1 and M4). The candidate packages are installed the way a consumer
 * installs a release: built distribution tarballs of this tree (`@comforge/cli` and its Comforge
 * dependencies, including the candidate `@comforge/core`), `npm install --offline`, nothing linked
 * to the workspace. The repository owner's setup is committed before any initiative starts: the
 * configuration with `workflow.tdd` in enforce, the hooks of all three clients in enforce
 * `--fail-closed`, and optionally a methodology skill (Superpowers' test-driven-development).
 * Then `comforge start DEMO-1` creates the checkout an agent works in, provisioned with
 * `npm ci --offline`.
 *
 * Prints the primary checkout, the initiative checkout and the command prefix to use from it.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { packDistribution } from "../../../tooling/release/pack.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const dir = path.resolve(arg("--dir") ?? "tdd-hosts");
const superpowers = arg("--superpowers");
const REPO = path.resolve(import.meta.dir, "../../..");

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: "TDD Host Check",
  GIT_AUTHOR_EMAIL: "tdd-host-check@example.invalid",
  GIT_COMMITTER_NAME: "TDD Host Check",
  GIT_COMMITTER_EMAIL: "tdd-host-check@example.invalid",
};
function run(cwd: string, ...argv: string[]): string {
  const r = spawnSync(argv[0] as string, argv.slice(1), { cwd, env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${argv.join(" ")} in ${cwd}: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

rmSync(dir, { recursive: true, force: true });
const deps = path.join(dir, "tarballs");
mkdirSync(deps, { recursive: true });

// The candidate: this tree's built distributions, never workspace links.
const cliManifest = JSON.parse(readFileSync(path.join(REPO, "packages/cli/package.json"), "utf8"));
const tarballs: Record<string, string> = {
  "@comforge/cli": `file:${packDistribution(deps, path.join(REPO, "packages/cli")).tarball}`,
};
for (const dep of Object.keys(cliManifest.dependencies as Record<string, string>)) {
  if (dep.startsWith("@comforge/")) {
    tarballs[dep] =
      `file:${packDistribution(deps, path.join(REPO, "packages", dep.slice(10))).tarball}`;
  } else {
    const t = run(deps, "npm", "pack", "--silent", path.join(REPO, "node_modules", dep));
    tarballs[dep] = `file:${path.join(deps, t)}`;
  }
}

const remote = path.join(dir, "remote.git");
const primary = path.join(dir, "demo");
run(dir, "git", "init", "--quiet", "--bare", "--initial-branch=main", remote);
run(dir, "git", "clone", "--quiet", remote, primary);
run(primary, "git", "checkout", "--quiet", "-b", "main");

const overrides = Object.fromEntries(
  Object.entries(tarballs).filter(([n]) => n !== "@comforge/cli"),
);
writeFileSync(
  path.join(primary, "package.json"),
  `${JSON.stringify({ name: "tdd-host-demo", private: true, type: "module", dependencies: tarballs, overrides }, null, 2)}\n`,
);
writeFileSync(path.join(primary, ".gitignore"), "node_modules/\n");
run(primary, "npm", "install", "--offline", "--no-audit", "--no-fund", "--ignore-scripts");
// The hook install requires an exact pin, as a release would be: the manifest names the version,
// and the lock resolves it to the candidate tarball (the way a mirror or an offline cache would).
const exact = JSON.parse(
  readFileSync(path.join(primary, "node_modules/@comforge/cli/package.json"), "utf8"),
).version;
for (const file of ["package.json", "package-lock.json"]) {
  const json = JSON.parse(readFileSync(path.join(primary, file), "utf8"));
  const target = file === "package.json" ? json : json.packages[""];
  target.dependencies["@comforge/cli"] = exact;
  writeFileSync(path.join(primary, file), `${JSON.stringify(json, null, 2)}\n`);
}
run(primary, "npm", "ci", "--offline", "--no-audit", "--no-fund", "--ignore-scripts");

const BUN_RUNNER = ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"];
writeFileSync(
  path.join(primary, "comforge.config.json"),
  `${JSON.stringify(
    {
      schema: "comforge-config/v1",
      repository: { owner: "example", name: "tdd-host-demo", baseBranch: "main", remote: "origin" },
      checkout: {
        provision: [["npm", "ci", "--offline", "--no-audit", "--no-fund", "--ignore-scripts"]],
      },
      validation: { commands: [{ name: "test", run: ["bun", "test"] }] },
      workflow: {
        tdd: { mode: "enforce", testPaths: ["test/**"], runner: { kind: "bun", run: BUN_RUNNER } },
      },
    },
    null,
    2,
  )}\n`,
);
writeFileSync(path.join(primary, "README.md"), "# TDD host demo\n\nA throwaway repository.\n");

// The owner's agent integration: every client's hook, enforce and fail-closed.
const comforge = (cwd: string, ...a: string[]) =>
  run(cwd, path.join(primary, "node_modules/.bin/comforge"), ...a);
for (const client of ["claude-code", "codex", "opencode"])
  comforge(
    primary,
    "agent",
    "install",
    "--client",
    client,
    "--hooks",
    "--mode",
    "enforce",
    "--fail-closed",
    "--write",
  );
if (superpowers) {
  const target = path.join(primary, ".claude", "skills", "test-driven-development");
  mkdirSync(target, { recursive: true });
  cpSync(superpowers, target, { recursive: true });
}
run(primary, "git", "add", "-A");
run(primary, "git", "commit", "--quiet", "-m", "chore: configure comforge with the TDD policy");
run(primary, "git", "push", "--quiet", "origin", "main");

const started = JSON.parse(comforge(primary, "start", "DEMO-1", "--json"));
console.log(
  JSON.stringify(
    {
      primary,
      checkout: started.checkout,
      tdd: started.tdd,
      comforge: `${path.join(primary, "node_modules/.bin/comforge")} --cwd ${primary}`,
      tarballs: Object.keys(tarballs),
    },
    null,
    2,
  ),
);
