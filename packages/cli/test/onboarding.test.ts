import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CAPABILITY_IDS } from "../src/adoption.ts";
import { main } from "../src/cli.ts";
import { init } from "../src/commands/init.ts";
import { parseConfig } from "../src/config.ts";
import { CAPABILITY_STATUSES } from "../src/diagnostics.ts";
import { spawnRun } from "../src/runtime.ts";
import { baseConfig, createWorld, gitEnv, TOKEN, type World } from "./harness.ts";

// Onboarding: the base branch from the remote (or explicitly unknown), languages and validation
// commands from the repository's own files without running any of them, a rerun that keeps every
// value the owner set, editable policies, and doctor's states and capability statuses.

const scratches: string[] = [];
let world: World | undefined;
afterEach(() => {
  for (const s of scratches.splice(0)) rmSync(s, { recursive: true, force: true });
  world?.dispose();
  world = undefined;
});

interface Fixture {
  repo: string;
  remote: string;
  sh(cwd: string, ...args: string[]): string;
  write(file: string, content: string): void;
  // biome-ignore lint/suspicious/noExplicitAny: tests read command JSON by path
  cli(args: string[]): Promise<{ code: number; json: any }>;
}

/**
 * A clone of a local bare remote that looks like github.com/acme/widgets. `seed` files become the
 * remote's first commit on `branch` (none: an empty remote and an unborn clone).
 */
function fixture(seed: Record<string, string> | null, branch = "main"): Fixture {
  const scratch = mkdtempSync(path.join(tmpdir(), "comforge-onboarding-"));
  scratches.push(scratch);
  const home = path.join(scratch, "home");
  mkdirSync(home);
  const env = gitEnv(home);
  const sh = (cwd: string, ...args: string[]) => {
    const r = spawnRun(args[0] as string, args.slice(1), { cwd, env });
    if (r.status !== 0) throw new Error(`${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const remote = path.join(scratch, "remote.git");
  if (seed) {
    const s = path.join(scratch, "seed");
    mkdirSync(s);
    sh(s, "git", "init", "--quiet", "-b", branch);
    for (const [f, c] of Object.entries(seed)) {
      mkdirSync(path.dirname(path.join(s, f)), { recursive: true });
      writeFileSync(path.join(s, f), c);
    }
    sh(s, "git", "add", "-A");
    sh(s, "git", "commit", "--quiet", "-m", "seed");
    sh(scratch, "git", "clone", "--quiet", "--bare", s, remote);
  } else sh(scratch, "git", "init", "--quiet", "--bare", "-b", branch, remote);
  writeFileSync(
    path.join(home, "gitconfig"),
    `${readFileSync(path.join(home, "gitconfig"), "utf8")}[url "${remote}"]\n\tinsteadOf = https://github.com/acme/widgets.git\n`,
  );
  const repo = path.join(scratch, "widgets");
  sh(scratch, "git", "clone", "--quiet", "https://github.com/acme/widgets.git", repo);
  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), content);
  };
  const cli = async (args: string[]) => {
    let out = "";
    const code = await main(
      [...args, "--json"],
      {
        cwd: repo,
        env: { ...env, ACME_TOKEN: TOKEN },
        now: () => 1_900_000_000_000,
        run: spawnRun,
      },
      {
        out: (t) => {
          out += t;
        },
        err: (t) => {
          out += t;
        },
      },
    );
    return { code, json: JSON.parse(out) };
  };
  return { repo, remote, sh, write, cli };
}

const GO = {
  "go.mod": "module example.com/hookrelay\n\ngo 1.22\n",
  "cmd/hookrelay/main.go":
    'package main\n\nimport "example.com/hookrelay/internal/service"\n\nfunc main() { service.Run() }\n',
  "internal/service/service.go":
    'package service\n\nimport "example.com/hookrelay/internal/delivery"\n\nfunc Run() { delivery.Send() }\n',
  "internal/delivery/delivery.go": "package delivery\n\nfunc Send() {}\n",
};
const TS = {
  "package.json": `${JSON.stringify({
    name: "app",
    scripts: { lint: "biome check .", typecheck: "tsc --noEmit", test: "touch RAN-A-SCRIPT" },
    devDependencies: { "@comforge/cli": "0.20.0" },
  })}\n`,
  "tsconfig.json": "{}\n",
  "bun.lock": "",
  "src/api/index.ts":
    'import { save } from "../store/index.ts";\nexport const api = () => save();\n',
  "src/store/index.ts": "export const save = () => 1;\n",
};

describe("base branch", () => {
  test("an empty remote and an unborn clone: inferred from the checkout, never assumed to exist", async () => {
    const f = fixture(null);
    const r = await f.cli(["init"]);
    expect(r.code).toBe(0);
    expect(r.json.repository).toMatchObject({
      defaultBranch: "main",
      branchSource: "local",
      branchStatus: "inferred",
      remoteEmpty: true,
      layout: "empty",
    });
    expect(r.json.notes.join("\n")).toContain("origin has no branches yet");
    expect(r.json.notes.join("\n")).toContain("--language");
  });

  test("a README-only remote whose default is trunk: confirmed by the remote", async () => {
    const f = fixture({ "README.md": "# widgets\n" }, "trunk");
    const r = await f.cli(["init"]);
    expect(r.json.repository).toMatchObject({
      defaultBranch: "trunk",
      branchSource: "remote",
      branchStatus: "confirmed",
    });
    expect(r.json.content.repository.baseBranch).toBe("trunk");
  });

  test("a stale origin/HEAD is reported; an explicit override wins and the conflict is named", async () => {
    const f = fixture({ "README.md": "# widgets\n" }, "trunk");
    f.sh(f.repo, "git", "branch", "--quiet", "old", "HEAD");
    f.sh(f.repo, "git", "update-ref", "refs/remotes/origin/old", "HEAD");
    f.sh(f.repo, "git", "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/old");
    const stale = await f.cli(["init"]);
    expect(stale.json.repository.defaultBranch).toBe("trunk");
    expect(stale.json.notes.join("\n")).toContain("stale");
    const chosen = await f.cli(["init", "--base-branch", "release"]);
    expect(chosen.json.repository).toMatchObject({
      defaultBranch: "release",
      branchSource: "override",
    });
    expect(chosen.json.notes.join("\n")).toContain("the remote's default branch is trunk");
  });

  test("a detached HEAD with nothing else to go on is unknown, and --write asks for --base-branch", async () => {
    const f = fixture({ "README.md": "# widgets\n" });
    f.sh(f.repo, "git", "checkout", "--quiet", "--detach");
    f.sh(f.repo, "git", "remote", "set-head", "origin", "--delete");
    const r = await f.cli(["init", "--offline", "--write"]);
    expect(r.json.repository.branchStatus).toBe("unknown");
    expect(r.code).toBe(1);
    expect(existsSync(path.join(f.repo, "comforge.config.json"))).toBe(false);
  });
});

describe("languages and validation", () => {
  test("Go: a non-mutating format check, vet and test; race and govulncheck are advice", async () => {
    const f = fixture(GO);
    const r = await f.cli(["init"]);
    expect(r.json.repository.languages.map((l: { id: string }) => l.id)).toEqual(["go"]);
    expect(r.json.content.validation.commands.map((c: { name: string }) => c.name)).toEqual([
      "gofmt",
      "vet",
      "test",
    ]);
    expect(r.json.content.validation.commands[0].run.join(" ")).toContain("gofmt -l");
    expect(r.json.content.validation.commands[0].run.join(" ")).not.toContain("-w");
    expect(r.json.recommendations.join("\n")).toContain("-race");
    expect(r.json.recommendations.join("\n")).toContain("govulncheck");
  });

  test("TypeScript: the scripts it has, never run while detecting", async () => {
    const f = fixture(TS);
    const r = await f.cli(["init"]);
    expect(r.json.content.validation.commands.map((c: { run: string[] }) => c.run)).toEqual([
      ["bun", "run", "lint"],
      ["bun", "run", "typecheck"],
      ["bun", "run", "test"],
    ]);
    expect(existsSync(path.join(f.repo, "RAN-A-SCRIPT"))).toBe(false);
  });

  test("several languages and nested manifests are surfaced, not guessed", async () => {
    const f = fixture({ ...GO, ...TS, "tools/gen/package.json": "{}\n" });
    const r = await f.cli(["init"]);
    expect(r.json.repository.layout).toBe("nested");
    const names = r.json.content.validation.commands.map((c: { name: string }) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(r.json.notes.join("\n")).toContain("not guessed");
  });

  test("an empty repository takes --language and says it will re-detect", async () => {
    const f = fixture(null);
    const r = await f.cli(["init", "--language", "go"]);
    expect(r.json.repository.languages).toEqual([
      { id: "go", evidence: ["--language"], root: true },
    ]);
    expect(r.json.content.validation.commands.map((c: { name: string }) => c.name)).toContain(
      "vet",
    );
    expect((await f.cli(["init", "--language", "cobol"])).code).toBe(2);
  });
});

describe("rerunning and preserving", () => {
  test("a rerun adds only missing settings and keeps every value the owner set", async () => {
    const f = fixture(GO);
    const own = {
      schema: "comforge-config/v1",
      repository: { owner: "acme", name: "widgets", baseBranch: "main", remote: "origin" },
      validation: { commands: [{ name: "ci", run: ["make", "ci"] }] },
      evidence: { reportDir: "reports" },
    };
    f.write("comforge.config.json", `${JSON.stringify(own, null, 2)}\n`);
    const preview = await f.cli(["init", "--governed"]);
    expect(preview.json.state).toBe("different");
    const kinds = Object.fromEntries(
      preview.json.changes.map((c: { path: string; kind: string }) => [c.path, c.kind]),
    );
    expect(kinds["/validation/commands/vet"]).toBe("suggest");
    expect(kinds["/evidence/reportDir"]).toBe("keep");
    expect(kinds["/specification"]).toBe("add");
    const written = await f.cli(["init", "--governed", "--write"]);
    expect(written.json.written).toBe(true);
    const after = parseConfig(readFileSync(path.join(f.repo, "comforge.config.json"), "utf8"), "c");
    expect(after.validation.commands).toEqual([{ name: "ci", run: ["make", "ci"] }]);
    expect(after.evidence.reportDir).toBe("reports");
    expect(after.specification?.required).toBe(true);
    const text = readFileSync(path.join(f.repo, "comforge.config.json"), "utf8");
    const again = await f.cli(["init", "--governed", "--write"]);
    expect([again.json.written, again.json.files]).toEqual([false, []]);
    expect(readFileSync(path.join(f.repo, "comforge.config.json"), "utf8")).toBe(text);
  });

  test("an invalid configuration is never silently replaced", async () => {
    const f = fixture(GO);
    f.write("comforge.config.json", "{ not json");
    const r = await f.cli(["init", "--write"]);
    expect([r.code, r.json.error]).toEqual([1, "would-overwrite"]);
  });
});

describe("policies", () => {
  test("recommended: editable policies written once, with their validation and the security gate", async () => {
    const f = fixture(TS);
    const preview = await f.cli(["init", "--policies", "recommended"]);
    expect(preview.json.policies.map((p: { kind: string; state: string }) => p.state)).toEqual([
      "absent",
      "absent",
      "absent",
    ]);
    expect(preview.json.policies[0].content.domains.map((d: { id: string }) => d.id)).toEqual([
      "api",
      "store",
    ]);
    expect(existsSync(path.join(f.repo, "comforge.architecture.json"))).toBe(false);
    const r = await f.cli(["init", "--policies", "recommended", "--write"]);
    expect(r.json.files).toEqual([
      "comforge.config.json",
      "comforge.architecture.json",
      "comforge.hygiene.json",
      "comforge.security.json",
    ]);
    const config = parseConfig(
      readFileSync(path.join(f.repo, "comforge.config.json"), "utf8"),
      "c",
    );
    expect(config.validation.commands.find((c) => c.name === "architecture")?.run).toEqual([
      "node_modules/.bin/comforge",
      "architecture",
      "validate",
    ]);
    expect(config.verification.security?.policy).toBe("comforge.security.json");
    const security = JSON.parse(readFileSync(path.join(f.repo, "comforge.security.json"), "utf8"));
    expect(security.rules.map((x: { type: string }) => x.type)).toContain("policy-change");
    const again = await f.cli(["init", "--policies", "recommended", "--write"]);
    expect(again.json.policies.map((p: { state: string }) => p.state)).toEqual([
      "exists",
      "exists",
      "exists",
    ]);
    expect(again.json.files).toEqual([]);
  });

  test("Go without a package.json runs the checks through pinned npx packages, scripts off", async () => {
    const f = fixture(GO);
    const r = await f.cli(["init", "--policies", "architecture"]);
    const run = r.json.content.validation.commands.find(
      (c: { name: string }) => c.name === "architecture",
    ).run;
    expect(run.slice(0, 3)).toEqual(["npx", "--yes", "--ignore-scripts"]);
    expect(run).toContain("--package=tree-sitter-go@^0.25.0");
    expect(run.filter((a: string) => a.startsWith("--package=@comforge/"))).toHaveLength(2);
  });

  test("without @comforge/validation the policies are reported unavailable, nothing else changes", async () => {
    const f = fixture(GO);
    const r = await init(
      {
        cwd: f.repo,
        env: gitEnv(path.join(path.dirname(f.repo), "home")),
        now: Date.now,
        run: spawnRun,
      },
      {
        write: false,
        force: false,
        policies: ["security"],
        validationLoader: {
          resolve: () => {
            throw new Error("not installed");
          },
          load: async () => ({}),
        },
      },
    );
    const result = r.result as { policies: { state: string; notes: string[] }[] };
    expect(result.policies[0]?.state).toBe("unavailable");
    expect(result.policies[0]?.notes[0]).toContain("not installed");
  });
});

describe("doctor onboarding", () => {
  const ids = (r: { json: { onboarding: { capabilities: { id: string }[] } } }) =>
    r.json.onboarding.capabilities.map((c) => c.id);
  const status = (
    r: { json: { onboarding: { capabilities: { id: string; reasonCode: string }[] } } },
    id: string,
  ) => r.json.onboarding.capabilities.find((c) => c.id === id)?.reasonCode;

  test("uninitialized → local plan → awaiting the trusted baseline, never pushing", async () => {
    const f = fixture(GO);
    const first = await f.cli(["doctor"]);
    expect(first.json.onboarding.state).toBe("uninitialized");
    expect(ids(first)).toEqual([...CAPABILITY_IDS]);
    for (const c of first.json.onboarding.capabilities)
      expect(CAPABILITY_STATUSES).toContain(c.status);
    // TDD is listed for the owner to choose, but never recommended or active by default.
    for (const c of first.json.onboarding.capabilities.filter((c: { id: string }) =>
      c.id.startsWith("tdd"),
    ))
      expect(["available", "unsupported"]).toContain(c.status);
    await f.cli(["init", "--write"]);
    const plan = await f.cli(["doctor"]);
    expect(plan.json.onboarding.state).toBe("local-plan");
    expect(status(plan, "governed-delivery")).toBe("BASELINE_MISSING");
    f.sh(f.repo, "git", "add", "-A");
    f.sh(f.repo, "git", "commit", "--quiet", "-m", "adopt");
    const committed = await f.cli(["doctor"]);
    expect(committed.json.onboarding.state).toBe("awaiting-trusted-baseline");
    expect(committed.json.onboarding.next[0]).toContain("normal review");
    expect(f.sh(f.remote, "git", "rev-parse", "main")).not.toBe(
      f.sh(f.repo, "git", "rev-parse", "HEAD"),
    );
  });

  test("a trusted baseline without authorization is read-only; the guidance never shows the credential", async () => {
    world = createWorld({
      config: baseConfig({ security: { credentials: { source: "env", variable: "ACME_TOKEN" } } }),
    });
    const r = await world.cli(["doctor"]);
    expect(r.json.onboarding).toMatchObject({
      state: "awaiting-owner-authorization",
      readOnlyReady: true,
      trustedBaseline: { status: "present", ref: "origin/main" },
      authorization: { mode: null, writes: "refused", credential: { present: true } },
    });
    expect(r.json.onboarding.trustedBaseline.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(status(r, "governed-delivery")).toBe("AUTHORIZATION_MISSING");
    expect(r.out).not.toContain(TOKEN);
  });

  test("ready: governed delivery active once the owner set authorization on the base", async () => {
    world = createWorld();
    const r = await world.cli(["doctor"]);
    expect(r.json.onboarding.state).toBe("ready-governed");
    expect(status(r, "governed-delivery")).toBe("READY");
  });

  test("capabilities a Go repository cannot use say why", async () => {
    const f = fixture(GO);
    const r = await f.cli(["doctor", "--offline"]);
    expect(status(r, "mcp")).toBe("MCP_NEEDS_PACKAGE_JSON");
    expect(status(r, "agent-hooks")).toBe("HOOK_NEEDS_PACKAGE_JSON");
    expect(status(r, "architecture")).toBe("POLICY_MISSING");
    expect(status(r, "policy-governance")).toBe("SECURITY_POLICY_MISSING");
  });
});

describe("test-driven development is opt-in", () => {
  const TS_TESTED = { ...TS, "src/store/index.test.ts": "import { test } from 'bun:test';\n" };
  const tddOf = (f: Fixture) =>
    JSON.parse(readFileSync(path.join(f.repo, "comforge.config.json"), "utf8")).workflow?.tdd;
  const capabilityOf = (
    r: { json: { onboarding: { capabilities: { id: string }[] } } },
    id: string,
    // biome-ignore lint/suspicious/noExplicitAny: tests read command JSON by path
  ): any => r.json.onboarding.capabilities.find((c) => c.id === id);

  test("without --tdd nothing is written or recommended; the proposal is information only", async () => {
    const f = fixture(TS_TESTED);
    const r = await f.cli(["init", "--write", "--offline"]);
    expect(r.code).toBe(0);
    expect(tddOf(f)).toBeUndefined();
    expect(r.json.tdd).toMatchObject({ configured: null, chosen: null });
    expect(r.json.tdd.proposal.status).toBe("focused");
    expect(JSON.stringify(r.json.recommendations)).not.toMatch(/tdd|test-driven/i);
    expect(existsSync(path.join(f.repo, "RAN-A-SCRIPT"))).toBe(false);
    const d = await f.cli(["doctor", "--offline"]);
    expect(capabilityOf(d, "tdd")).toMatchObject({ status: "available", reasonCode: "TDD_OFF" });
  });

  test("--tdd off on Bun: a {changed} runner from the files that exist, off for every task until it opts in", async () => {
    const f = fixture(TS_TESTED);
    const r = await f.cli(["init", "--tdd", "off", "--write", "--offline"]);
    expect(r.code).toBe(0);
    expect(tddOf(f)).toEqual({
      mode: "off",
      protectTests: true,
      testPaths: ["**/*.test.ts"],
      supportPaths: [],
      runner: {
        kind: "bun",
        run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}", "{changed}"],
      },
    });
    parseConfig(readFileSync(path.join(f.repo, "comforge.config.json"), "utf8"), "test");
    expect(existsSync(path.join(f.repo, "RAN-A-SCRIPT"))).toBe(false);
  });

  test("Vitest: the installed binary with its JSON report, never npx", async () => {
    const f = fixture({
      "package.json": `${JSON.stringify({
        name: "web",
        scripts: { test: "vitest run" },
        devDependencies: { vitest: "3.2.7" },
      })}\n`,
      "tsconfig.json": "{}\n",
      "src/a.spec.ts": "",
    });
    await f.cli(["init", "--tdd", "observe", "--write", "--offline"]);
    expect(tddOf(f)).toMatchObject({
      mode: "observe",
      testPaths: ["**/*.spec.ts"],
      runner: {
        kind: "vitest",
        run: [
          "node_modules/.bin/vitest",
          "run",
          "--reporter=json",
          "--outputFile={report}",
          "{changed}",
        ],
      },
    });
  });

  test("Go gets the whole command, never a file selection; Jest and Playwright are not guessed", async () => {
    const go = fixture(GO);
    const r = await go.cli(["init", "--tdd", "off", "--write", "--offline"]);
    expect(r.json.tdd.proposal.status).toBe("fixed-command");
    expect(tddOf(go).runner).toEqual({ kind: "go", run: ["go", "test", "-json", "./..."] });
    expect(JSON.stringify(tddOf(go))).not.toContain("{changed}");
    for (const dep of ["jest", "@playwright/test"]) {
      const f = fixture({
        "package.json": `${JSON.stringify({ name: "x", devDependencies: { [dep]: "1.0.0" } })}\n`,
      });
      const j = await f.cli(["init", "--tdd", "off", "--write", "--offline"]);
      expect(j.code).toBe(0);
      expect(j.json.tdd.proposal.status).toBe("unsupported");
      expect(j.json.notes.join("\n")).toContain("nothing written to workflow.tdd");
      expect(tddOf(f)).toBeUndefined();
    }
  });

  test("a rerun keeps the owner's TDD policy: never lowered, never switched to {changed}", async () => {
    const f = fixture(TS_TESTED);
    await f.cli(["init", "--write", "--offline"]);
    const file = path.join(f.repo, "comforge.config.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    const owner = {
      mode: "enforce",
      protectTests: true,
      testPaths: ["test/**/*.test.ts"],
      supportPaths: [],
      runner: {
        kind: "bun",
        run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
      },
    };
    config.workflow = { tdd: owner };
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
    const r = await f.cli(["init", "--tdd", "off", "--write", "--offline"]);
    expect(r.code).toBe(0);
    expect(tddOf(f)).toEqual(owner);
    const kept = r.json.changes
      .filter((c: { kind: string }) => c.kind === "keep")
      .map((c: { path: string }) => c.path);
    expect(kept).toEqual(
      expect.arrayContaining([
        "/workflow/tdd/mode",
        "/workflow/tdd/runner/run",
        "/workflow/tdd/testPaths",
      ]),
    );
    expect(r.json.tdd.configured.mode).toBe("enforce");
  });

  test("doctor: a working-copy policy waits for the base; a trusted {changed} runner is active", async () => {
    const f = fixture(TS_TESTED);
    await f.cli(["init", "--tdd", "off", "--write", "--offline"]);
    const pending = await f.cli(["doctor", "--offline"]);
    expect(capabilityOf(pending, "tdd")).toMatchObject({
      status: "blocked",
      reasonCode: "TDD_NOT_ON_BASE",
    });
    f.sh(f.repo, "git", "add", "-A");
    f.sh(f.repo, "git", "commit", "--quiet", "-m", "adopt");
    f.sh(f.repo, "git", "push", "--quiet", "origin", "HEAD:main");
    f.sh(f.repo, "git", "fetch", "--quiet", "origin");
    const trusted = await f.cli(["doctor", "--offline"]);
    expect(capabilityOf(trusted, "tdd")).toMatchObject({
      status: "active",
      reasonCode: "TDD_TASK_OPT_IN",
    });
    expect(capabilityOf(trusted, "tdd-recovery").status).toBe("active");
    expect(capabilityOf(trusted, "tdd-focused-runs")).toMatchObject({
      status: "active",
      reasonCode: "FOCUSED_SELECTION",
    });
  });
});

describe("diagnostics never confer authority", () => {
  test("an uncommitted authorization in the working copy does not make doctor ready-governed", async () => {
    world = createWorld({
      config: baseConfig({ security: { credentials: { source: "env", variable: "ACME_TOKEN" } } }),
    });
    const file = path.join(world.primary, "comforge.config.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    config.security.authorization = { mode: "operator" };
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
    const r = await world.cli(["doctor"]);
    expect(r.json.onboarding.state).toBe("awaiting-owner-authorization");
    expect(r.json.onboarding.authorization).toMatchObject({
      mode: null,
      writes: "refused",
      workingMode: "operator",
    });
    const governed = r.json.onboarding.capabilities.find(
      (c: { id: string }) => c.id === "governed-delivery",
    );
    expect(governed.reasonCode).toBe("AUTHORIZATION_MISSING");
  });
});
