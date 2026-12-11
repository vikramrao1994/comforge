/**
 * A clean consumer set up from the candidate tarballs, onboarded and run through one real TDD
 * cycle. FIXTURE, not production: the GitHub repository is a local bare remote standing in for
 * github.com/acme/widgets (a Git `insteadOf`), no specification issue or credential exists, and
 * nothing is published. What is real: the packed @comforge/cli and @comforge/validation installed
 * with `bun install` into an empty directory, the installed `comforge` binary run as a
 * subprocess, and `bun test` run by Comforge itself for RED and GREEN.
 *
 *   bun evidence/adoption-001/consumer-smoke.ts --tarballs DIR [--out FILE]
 *
 * DIR holds the candidate tarballs (comforge-cli-*.tgz, comforge-validation-*.tgz). Their
 * dependencies (@comforge/core, github, ledger, zod) come from the public registry.
 */
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const tarballs = path.resolve(arg("--tarballs") ?? "");
const out = arg("--out");
const tgz = (prefix: string) => {
  const f = readdirSync(tarballs).find((n) => n.startsWith(prefix) && n.endsWith(".tgz"));
  if (!f) throw new Error(`no ${prefix}*.tgz in ${tarballs}`);
  return path.join(tarballs, f);
};

const scratch = mkdtempSync(path.join(tmpdir(), "comforge-consumer-"));
const home = path.join(scratch, "home");
mkdirSync(home);
const remote = path.join(scratch, "widgets.git");
const repo = path.join(scratch, "widgets");
writeFileSync(
  path.join(home, "gitconfig"),
  `[user]\n\tname = Fixture\n\temail = fixture@example.invalid\n[init]\n\tdefaultBranch = main\n[url "${remote}"]\n\tinsteadOf = https://github.com/acme/widgets.git\n`,
);
const env = {
  PATH: process.env.PATH ?? "",
  HOME: home,
  GIT_CONFIG_GLOBAL: path.join(home, "gitconfig"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};
const steps: { step: string; ok: boolean; detail: unknown }[] = [];
const run = (cwd: string, cmd: string[], allowFail = false) => {
  const r = spawnSync(cmd[0] as string, cmd.slice(1), { cwd, env, encoding: "utf8" });
  if (r.status !== 0 && !allowFail)
    throw new Error(`${cmd.join(" ")} exited ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r;
};
const json = (cwd: string, args: string[], allowFail = false) => {
  const r = run(cwd, ["node_modules/.bin/comforge", ...args, "--json"], allowFail);
  return { code: r.status, body: JSON.parse(r.stdout || r.stderr || "{}") };
};
const record = (step: string, ok: boolean, detail: unknown) => {
  steps.push({ step, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${step}`);
};
const write = (file: string, text: string, dir = repo) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};

try {
  // An empty remote and a consumer with only its own code and one existing test.
  run(scratch, ["git", "init", "--quiet", "--bare", "-b", "main", remote]);
  run(scratch, ["git", "clone", "--quiet", "https://github.com/acme/widgets.git", repo]);
  write(
    "package.json",
    `${JSON.stringify(
      {
        name: "widgets",
        private: true,
        scripts: { test: "bun test" },
        devDependencies: {
          "@comforge/cli": `file:${tgz("comforge-cli-")}`,
          "@comforge/validation": `file:${tgz("comforge-validation-")}`,
        },
      },
      null,
      2,
    )}\n`,
  );
  write("tsconfig.json", "{}\n");
  write(".gitignore", "node_modules/\n");
  write("src/sum.ts", "export const sum = (a: number, b: number) => a + b;\n");
  write(
    "test/sum.test.ts",
    'import { expect, test } from "bun:test";\nimport { sum } from "../src/sum.ts";\ntest("adds", () => expect(sum(1, 2)).toBe(3));\n',
  );
  run(repo, ["bun", "install"]);
  const version = JSON.parse(
    readFileSync(path.join(repo, "node_modules/@comforge/cli/package.json"), "utf8"),
  ).version;
  record("clean install of the candidate tarballs", true, {
    cli: version,
    validation: JSON.parse(
      readFileSync(path.join(repo, "node_modules/@comforge/validation/package.json"), "utf8"),
    ).version,
  });

  // Onboarding: preview, then write with the owner's explicit TDD choice.
  const preview = json(repo, ["init", "--offline"]);
  record("init preview: TDD off, nothing written, a {changed} runner proposed", !preview.body.written &&
    preview.body.tdd.chosen === null && preview.body.tdd.proposal.status === "focused", preview.body.tdd);
  const init = json(repo, ["init", "--tdd", "off", "--policies", "hygiene,security", "--write", "--offline"]);
  const config = JSON.parse(readFileSync(path.join(repo, "comforge.config.json"), "utf8"));
  // Fixture-only: no specification issue exists here, so tasks run without one. A governed
  // repository keeps specification.required (init --governed) and starts from an issue.
  config.security = { ...(config.security ?? {}), authorization: { mode: "operator" } };
  writeFileSync(path.join(repo, "comforge.config.json"), `${JSON.stringify(config, null, 2)}\n`);
  record("init --tdd off --write: workflow.tdd with {changed}, default off", init.code === 0 &&
    config.workflow.tdd.mode === "off" && config.workflow.tdd.runner.run.includes("{changed}"), {
    files: init.body.files,
    tdd: config.workflow.tdd,
  });
  run(repo, ["git", "add", "-A"]);
  run(repo, ["git", "commit", "--quiet", "-m", "chore: adopt comforge"]);
  run(repo, ["git", "push", "--quiet", "origin", "HEAD:main"]); // the fixture's "merge to base"
  run(repo, ["git", "fetch", "--quiet", "origin"]);
  const doctor = json(repo, ["doctor", "--offline"], true);
  const cap = (id: string) =>
    doctor.body.onboarding.capabilities.find((c: { id: string }) => c.id === id);
  record("doctor: TDD active for tasks that opt in; focused runs active", cap("tdd").reasonCode ===
    "TDD_TASK_OPT_IN" && cap("tdd-focused-runs").status === "active", {
    state: doctor.body.onboarding.state,
    tdd: cap("tdd"),
    focused: cap("tdd-focused-runs"),
  });

  // One task opts in: a real RED/GREEN cycle run by Comforge.
  const start = json(repo, ["start", "DEMO-1", "--tdd", "enforce"], true);
  record("start --tdd enforce", start.code === 0, start.code === 0 ? { checkout: start.body.checkout, tdd: start.body.tdd } : start.body);
  if (start.code !== 0) throw new Error("start failed");
  const checkout = start.body.checkout as string;
  const tdd = (args: string[]) => json(repo, ["tdd", ...args], true);
  const begin = tdd(["begin", "DEMO-1", "--criterion", "C1", "--expect", "test/sum.test.ts::multiplies", "--allow-missing"]);
  record("tdd begin", begin.code === 0, begin.body);
  write(
    "test/sum.test.ts",
    'import { expect, test } from "bun:test";\nimport { product, sum } from "../src/sum.ts";\ntest("adds", () => expect(sum(1, 2)).toBe(3));\ntest("multiplies", () => expect(product(2, 3)).toBe(6));\n',
    checkout,
  );
  const red = tdd(["red", "DEMO-1"]);
  record("tdd red: the new test fails for the expected reason, only the changed file runs", red.code === 0, red.body);
  write(
    "src/sum.ts",
    "export const sum = (a: number, b: number) => a + b;\nexport const product = (a: number, b: number) => a * b;\n",
    checkout,
  );
  const green = tdd(["green", "DEMO-1"]);
  record("tdd green", green.code === 0, green.body);
  const refactor = tdd(["refactor", "DEMO-1", "--no-op"]);
  record("tdd refactor --no-op", refactor.code === 0, refactor.body);
  run(checkout, ["git", "add", "-A"]);
  run(checkout, ["git", "commit", "--quiet", "-m", "feat: product\n\nTicket: DEMO-1"]);
  const verify = json(repo, ["verify", "DEMO-1"], true);
  record("verify: PASS with the cycle's evidence", verify.code === 0 && verify.body.status === "PASS", {
    status: verify.body.status,
    tdd: verify.body.tdd,
  });
  // The recorded evidence: which files each run selected through {changed}.
  const selections: unknown[] = [];
  const find = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(find);
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) k === "selection" ? selections.push(x) : find(x);
  };
  const state = run(repo, ["git", "rev-parse", "--git-common-dir"]).stdout.trim();
  for (const f of readdirSync(path.resolve(repo, state, "comforge"), { recursive: true }))
    if (String(f).endsWith(".json"))
      try {
        find(JSON.parse(readFileSync(path.resolve(repo, state, "comforge", String(f)), "utf8")));
      } catch {}
  record(
    "evidence: every run selected only the changed test file",
    selections.length > 0 &&
      selections.every((s) => JSON.stringify((s as { files: string[] }).files) === '["test/sum.test.ts"]'),
    selections,
  );
} catch (error) {
  record("unexpected failure", false, String(error));
} finally {
  const failed = steps.filter((s) => !s.ok).length;
  const report = {
    schema: "comforge-consumer-smoke/v1",
    kind: "fixture",
    note: "a local bare remote stands in for GitHub; no issue, credential or publication; operator authorization and specification.required false are fixture settings",
    steps,
    result: failed === 0 ? "PASS" : "FAIL",
  };
  // Machine paths are replaced: the evidence names files relative to the throwaway directory.
  let text = `${JSON.stringify(report, null, 2)}\n`;
  for (const p of [realpathSync(scratch), scratch, tarballs]) text = text.replaceAll(p, "<scratch>");
  if (out) writeFileSync(out, text);
  rmSync(scratch, { recursive: true, force: true });
  console.log(report.result);
  process.exit(failed === 0 ? 0 : 1);
}
