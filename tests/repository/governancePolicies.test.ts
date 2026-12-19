/**
 * Negative and positive controls for this repository's own hygiene and security policies, judged
 * by the published engines of harness/ (issue #107). Each case builds a scratch
 * Git repository from the committed policies, makes one change and runs the real CLI. Synthetic
 * data only: the credential-shaped value is assembled at runtime and never printed back.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO = path.resolve(import.meta.dir, "../..");
const CLI = path.join(REPO, "harness/node_modules/@comforge/cli/dist/cli.js");
const installed = existsSync(CLI);
const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function git(root: string, ...args: string[]) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function write(root: string, rel: string, text: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
}

const SETTINGS = {
  permissions: { deny: ["Bash(git push:*)"] },
  hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "tooling/agent-hook.sh claude-code", timeout: 10, onFailure: "block" }] }] },
};

const CI = `name: CI
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  checks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0
        with:
          persist-credentials: false
      - run: bun run lint
      - run: bun run typecheck
      - run: bun run validate
      - run: bun test --isolate tests/repository
      - run: bun tooling/ci/runTests.ts
      - run: bun harness/node_modules/@comforge/cli/dist/cli.js security check --base "origin/main" --require-trusted-policy
      - run: bun tooling/ci/gate.ts
`;

/** A scratch repository whose main branch holds this repository's committed security policy. */
function securityRepo(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "self-governance-sec-")));
  roots.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "t@example.invalid");
  git(root, "config", "user.name", "t");
  cpSync(path.join(REPO, "comforge.security.json"), path.join(root, "comforge.security.json"));
  write(root, "comforge.security-baseline.json", `${JSON.stringify({ schema: "comforge-security-baseline/v1", entries: [] }, null, 2)}\n`);
  write(root, ".claude/settings.json", `${JSON.stringify(SETTINGS, null, 2)}\n`);
  write(root, ".github/workflows/ci.yml", CI);
  write(
    root,
    "package.json",
    `${JSON.stringify({ name: "x", private: true, scripts: { lint: "biome check .", test: "bun test", validate: "bun tooling/validate.ts" } }, null, 2)}\n`,
  );
  write(
    root,
    "comforge.config.json",
    `${JSON.stringify(
      {
        validation: {
          commands: [
            { name: "lint", run: ["bun", "run", "lint"] },
            { name: "test", run: ["bun", "run", "test"] },
          ],
        },
      },
      null,
      2,
    )}\n`,
  );
  write(root, "releases/records/cli/1.0.0/RELEASE.json", '{"version":"1.0.0"}\n');
  write(root, "releases/baseline/cli/RELEASE.json", '{"version":"1.0.0"}\n');
  write(root, "src/a.ts", "export const a = 1;\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "base");
  git(root, "checkout", "-qb", "change");
  return root;
}

function check(root: string, extra: string[] = []) {
  git(root, "add", "-A");
  git(root, "commit", "-qm", "change", "--allow-empty");
  const r = spawnSync(process.execPath, [CLI, "security", "check", "--base", "main", "--head", "HEAD", "--require-trusted-policy", "--json", ...extra], {
    cwd: root,
    encoding: "utf8",
  });
  const report = JSON.parse(r.stdout || "{}") as {
    outcome: string;
    policySource?: string;
    findings: { rule: string; code: string; blocking: boolean; path: string }[];
  };
  return {
    status: r.status,
    report,
    raw: r.stdout + r.stderr,
    blocking: report.findings.filter((f) => f.blocking).map((f) => `${f.rule}/${f.code} ${f.path}`),
  };
}

const settings = (root: string, change: (s: typeof SETTINGS & Record<string, unknown>) => void) => {
  const s = JSON.parse(readFileSync(path.join(root, ".claude/settings.json"), "utf8"));
  change(s);
  write(root, ".claude/settings.json", `${JSON.stringify(s, null, 2)}\n`);
};

describe.skipIf(!installed)("security policy: the trusted base judges the change", () => {
  test("a legitimate source change passes", () => {
    const root = securityRepo();
    write(root, "src/a.ts", "export const a = 2;\n");
    const r = check(root);
    expect(r.blocking).toEqual([]);
    expect(r.status).toBe(0);
  });
  test("a new release record passes; editing, deleting or renaming one blocks", () => {
    let root = securityRepo();
    write(root, "releases/records/cli/1.0.1/RELEASE.json", '{"version":"1.0.1"}\n');
    expect(check(root).status).toBe(0);
    root = securityRepo();
    write(root, "releases/records/cli/1.0.0/RELEASE.json", '{"version":"1.0.0","edited":true}\n');
    expect(check(root).blocking).toEqual(["release-records/modified releases/records/cli/1.0.0/RELEASE.json"]);
    root = securityRepo();
    unlinkSync(path.join(root, "releases/records/cli/1.0.0/RELEASE.json"));
    expect(check(root).blocking).toEqual(["release-records/deleted releases/records/cli/1.0.0/RELEASE.json"]);
  });
  test("adopting a release as the planning baseline warns and does not block", () => {
    const root = securityRepo();
    write(root, "releases/baseline/cli/RELEASE.json", '{"version":"1.0.1"}\n');
    const r = check(root);
    expect(r.blocking).toEqual([]);
    expect(r.status).toBe(0);
    expect(r.report.findings.map((f) => `${f.rule}/${f.code} ${f.path}`)).toContain("release-baselines/modified releases/baseline/cli/RELEASE.json");
  });
  test("widening agent permissions or removing a guard blocks", () => {
    let root = securityRepo();
    settings(root, (s) => {
      s.permissions = { deny: [], allow: ["Bash(*)"] } as never;
    });
    const r = check(root);
    expect(r.status).toBe(1);
    expect(r.blocking).toContain("agent/deny-removed .claude/settings.json");
    expect(r.blocking).toContain("agent/allow-broad .claude/settings.json");
    root = securityRepo();
    settings(root, (s) => {
      s.hooks = { PreToolUse: [] } as never;
    });
    expect(check(root).blocking).toContain("agent/hook-removed .claude/settings.json");
    root = securityRepo();
    settings(root, (s) => {
      (s.hooks.PreToolUse[0] as { hooks: Record<string, unknown>[] }).hooks[0] = { type: "command", command: "tooling/agent-hook.sh claude-code", timeout: 1 };
    });
    expect(check(root).blocking).toContain("agent/hook-changed .claude/settings.json");
    root = securityRepo();
    settings(root, (s) => {
      (s as Record<string, unknown>).disableAllHooks = true;
    });
    expect(check(root).blocking).toContain("agent/hooks-disabled .claude/settings.json");
  });
  test("an MCP server with a plain-HTTP or unreviewed endpoint blocks", () => {
    const root = securityRepo();
    write(root, ".mcp.json", `${JSON.stringify({ mcpServers: { x: { type: "http", url: "http://mcp.example.com/mcp" } } }, null, 2)}\n`);
    expect(check(root).blocking).toContain("mcp/insecure-endpoint .mcp.json");
    const https = securityRepo();
    write(https, ".mcp.json", `${JSON.stringify({ mcpServers: { x: { type: "http", url: "https://mcp.example.com/mcp" } } }, null, 2)}\n`);
    expect(check(https).blocking).toContain("mcp/untrusted-endpoint .mcp.json");
  });
  test("committing a local environment file blocks, whatever it contains", () => {
    const root = securityRepo();
    write(root, "apps/web/.dev.vars", "X=1\n");
    git(root, "add", "-f", "apps/web/.dev.vars");
    expect(check(root).blocking).toContain("local-only/added apps/web/.dev.vars");
  });
  test("dropping or neutralizing a required CI step, or widening the token, blocks", () => {
    let root = securityRepo();
    write(root, ".github/workflows/ci.yml", CI.replace("      - run: bun run lint\n", ""));
    expect(check(root).blocking).toContain("ci/check-removed .github/workflows/ci.yml");
    root = securityRepo();
    write(
      root,
      ".github/workflows/ci.yml",
      CI.replace("      - run: bun tooling/ci/gate.ts\n", "      - run: bun tooling/ci/gate.ts\n        continue-on-error: true\n"),
    );
    expect(check(root).blocking).toContain("ci/check-weakened .github/workflows/ci.yml");
    root = securityRepo();
    write(root, ".github/workflows/ci.yml", CI.replace("  contents: read", "  contents: write"));
    expect(check(root).blocking).toContain("ci/permissions-widened .github/workflows/ci.yml");
    root = securityRepo();
    write(root, ".github/workflows/ci.yml", CI.replace("@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0", "@v4"));
    expect(check(root).blocking).toContain("ci/unpinned-action .github/workflows/ci.yml");
  });
  test("neutralizing a protected script or removing a verification command blocks", () => {
    let root = securityRepo();
    write(
      root,
      "package.json",
      `${JSON.stringify({ name: "x", private: true, scripts: { lint: "true", test: "bun test", validate: "bun tooling/validate.ts" } }, null, 2)}\n`,
    );
    expect(check(root).blocking).toContain("manifest/check-weakened package.json");
    root = securityRepo();
    write(root, "comforge.config.json", `${JSON.stringify({ validation: { commands: [{ name: "lint", run: ["bun", "run", "lint"] }] } }, null, 2)}\n`);
    expect(check(root).blocking).toContain("verification/removed comforge.config.json");
  });
  test("the candidate cannot relax the policy or accept its own finding", () => {
    let root = securityRepo();
    write(root, "comforge.security.json", `${JSON.stringify({ schema: "comforge-security-policy/v1", rules: [] }, null, 2)}\n`);
    write(root, "releases/records/cli/1.0.0/RELEASE.json", '{"edited":true}\n');
    let r = check(root);
    expect(r.blocking).toContain("self-protection/policy-modified comforge.security.json");
    expect(r.blocking).toContain("release-records/modified releases/records/cli/1.0.0/RELEASE.json"); // the base's policy applied
    root = securityRepo();
    write(root, "releases/records/cli/1.0.0/RELEASE.json", '{"edited":true}\n');
    const first = check(root);
    const id = (first.report.findings[0] as unknown as { id: string }).id;
    write(
      root,
      "comforge.security-baseline.json",
      `${JSON.stringify({ schema: "comforge-security-baseline/v1", entries: [{ id, rule: "release-records", code: "modified", path: "releases/records/cli/1.0.0/RELEASE.json", reason: "self-accepted" }] }, null, 2)}\n`,
    );
    r = check(root);
    expect(r.status).toBe(1);
    expect(r.blocking.some((b) => b.startsWith("self-protection/") || b.startsWith("baseline/"))).toBe(true);
  });
  test("a committed credential blocks and its value never appears in the report", () => {
    const root = securityRepo();
    const value = ["ghp", "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2"].join("_");
    write(root, "src/config.ts", `export const token = "${value}";\n`);
    const r = check(root);
    expect(r.blocking).toContain("secrets/github-token src/config.ts");
    expect(r.raw).not.toContain(value);
  });
  test("no policy at the trusted base is incomplete (exit 4), never a pass", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "self-governance-nopolicy-")));
    roots.push(root);
    git(root, "init", "-q", "-b", "main");
    git(root, "config", "user.email", "t@example.invalid");
    git(root, "config", "user.name", "t");
    write(root, "src/a.ts", "export const a = 1;\n");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "base");
    git(root, "checkout", "-qb", "change");
    cpSync(path.join(REPO, "comforge.security.json"), path.join(root, "comforge.security.json"));
    const r = check(root);
    expect(r.status).toBe(4);
    expect(r.report.outcome).toBe("incomplete");
  });
  test("a required scanner that is missing makes the run incomplete", () => {
    const root = securityRepo();
    const policy = JSON.parse(readFileSync(path.join(REPO, "comforge.security.json"), "utf8"));
    write(root, "trusted-with-scanner.json", JSON.stringify({ ...policy, scanners: { gitleaks: { required: true } } }));
    write(root, "src/a.ts", "export const a = 3;\n");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "change");
    // An empty PATH: the scanner cannot be found, whatever the machine has installed.
    const r = spawnSync(process.execPath, [CLI, "security", "validate", "--policy", "trusted-with-scanner.json", "--json"], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: "", HOME: root },
    });
    expect(r.status).toBe(4);
    expect(JSON.parse(r.stdout).outcome).toBe("incomplete");
  });
});

// ---------------------------------------------------------------------------------------------

/** A scratch copy of the files the hygiene policy reads. */
function hygieneRepo(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "self-governance-hyg-")));
  roots.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "t@example.invalid");
  git(root, "config", "user.name", "t");
  for (const f of [
    "comforge.hygiene.json",
    "comforge.config.json",
    "comforge.architecture.json",
    "comforge.security.json",
    "comforge.security-baseline.json",
    "harness/package.json",
    "harness/bun.lock",
    "tooling/agent-hook.sh",
    "tooling/agents/roleGuard.ts",
    ".claude/settings.json",
    ".github/workflows/ci.yml",
    ".github/rulesets/protect-main.json",
    "docs/contributing/reuse.md",
    "tsconfig.json",
    // The desktop application's trust boundaries (set desktop-trust-boundaries).
    "apps/desktop/src-tauri/build.rs",
    "apps/desktop/src-tauri/capabilities/main.json",
    "apps/desktop/src-tauri/tauri.conf.json",
    "apps/desktop/src-tauri/src/engine.rs",
    "apps/desktop/engine/routes.ts",
    "apps/desktop/engine/protocol.ts", // what routes.ts imports, so its facts are complete
  ])
    cpSync(path.join(REPO, f), path.join(root, f), { recursive: true });
  write(root, "releases/records/cli/1.0.0/RELEASE.json", "{}\n");
  write(root, "docs/decisions/0001-x.md", "# x\n");
  write(root, "packages/core/src/index.ts", "export const core = 1;\n");
  write(root, "apps/web/src/main.ts", 'import { x } from "../lib/x.ts";\nexport const y = x;\n');
  write(root, "apps/web/lib/x.ts", "export const x = 1;\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "base");
  return root;
}

function hygiene(root: string, action: "check" | "validate") {
  const r = spawnSync(process.execPath, [CLI, "hygiene", action, "--json"], { cwd: root, encoding: "utf8" });
  const report = JSON.parse(r.stdout || "{}") as { outcome: string; findings: { rule: string; severity: string; path?: string }[] };
  return {
    status: r.status,
    outcome: report.outcome,
    errors: report.findings.filter((f) => f.severity === "error").map((f) => `${f.rule} ${f.path ?? ""}`.trim()),
  };
}

describe.skipIf(!installed)("hygiene policy", () => {
  test("the scratch copy is clean", () => {
    expect(hygiene(hygieneRepo(), "validate")).toMatchObject({ status: 0, outcome: "pass", errors: [] });
  });
  test("a staged deletion or move of a release record or a decision is refused before the commit", () => {
    const root = hygieneRepo();
    git(root, "rm", "-q", "releases/records/cli/1.0.0/RELEASE.json");
    git(root, "mv", "docs/decisions/0001-x.md", "docs/decisions/0001-y.md");
    const r = hygiene(root, "check");
    expect(r.status).toBe(1);
    expect(r.errors).toContain("release-records-kept releases/records/cli/1.0.0/RELEASE.json");
    expect(r.errors.some((e) => e.startsWith("decisions-kept docs/decisions/0001-"))).toBe(true);
  });
  test("a desktop trust boundary deleted or moved is refused before the commit, and missing fails", () => {
    const root = hygieneRepo();
    git(root, "rm", "-q", "apps/desktop/src-tauri/capabilities/main.json");
    git(root, "mv", "apps/desktop/engine/routes.ts", "apps/desktop/engine/table.ts");
    const staged = hygiene(root, "check");
    expect(staged.status).toBe(1);
    expect(staged.errors).toContain("desktop-trust-boundaries-not-moved apps/desktop/src-tauri/capabilities/main.json");
    expect(staged.errors).toContain("desktop-trust-boundaries-not-moved apps/desktop/engine/routes.ts");
    const missing = hygiene(root, "validate");
    expect(missing.errors).toContain("desktop-trust-boundaries-kept apps/desktop/src-tauri/capabilities/main.json");
  });
  test("a harness upgrade without the pin table, or a missing governance entry point, fails", () => {
    const root = hygieneRepo();
    const pkg = readFileSync(path.join(root, "harness/package.json"), "utf8");
    writeFileSync(path.join(root, "harness/package.json"), pkg.replace(/"@comforge\/cli": "[0-9.]+"/, '"@comforge/cli": "9.9.9"'));
    unlinkSync(path.join(root, "tooling/agents/roleGuard.ts"));
    const r = hygiene(root, "validate");
    expect(r.status).toBe(1);
    expect(r.errors).toContain("harness-pin-cli docs/contributing/reuse.md");
    expect(r.errors).toContain("governance-present tooling/agents/roleGuard.ts");
  });
  test("an app importing a workspace candidate by path, or a package importing the harness, fails", () => {
    const root = hygieneRepo();
    write(root, "apps/web/src/bad.ts", 'import { core } from "../../../packages/core/src/index.ts";\nexport const z = core;\n');
    write(root, "harness/shim.ts", "export const h = 1;\n");
    write(root, "packages/core/src/bad.ts", 'import { h } from "../../../harness/shim.ts";\nexport const z = h;\n');
    const r = hygiene(root, "validate");
    expect(r.errors).toContain("apps-isolated apps/web/src/bad.ts");
    expect(r.errors).toContain("packages-self-contained packages/core/src/bad.ts");
  });
});
