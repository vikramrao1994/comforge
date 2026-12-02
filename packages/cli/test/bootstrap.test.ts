import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { main } from "../src/cli.ts";
import { parseConfig } from "../src/config.ts";
import { spawnRun } from "../src/runtime.ts";
import { baseConfig, createWorld, gitEnv, TOKEN, type World } from "./harness.ts";

// First-run bootstrap: an empty remote and a missing trusted base get an actionable diagnostic,
// doctor separates lifecycle readiness from generic health, and init --governed proposes the
// governance sections without granting a capability, setting authorization or pushing anything.

let world: World | undefined;
let scratch: string | undefined;
afterEach(() => {
  world?.dispose();
  world = undefined;
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = undefined;
});

/** A fresh clone of an empty bare remote with a GitHub-looking origin and a working config. */
function emptyRepository() {
  scratch = mkdtempSync(path.join(tmpdir(), "comforge-bootstrap-"));
  const home = path.join(scratch, "home");
  mkdirSync(home);
  const env = gitEnv(home);
  const remote = path.join(scratch, "remote.git");
  const repo = path.join(scratch, "widgets");
  const sh = (cwd: string, ...args: string[]) => {
    const r = spawnRun(args[0] as string, args.slice(1), { cwd, env });
    if (r.status !== 0) throw new Error(`${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  sh(scratch, "git", "init", "--quiet", "--bare", remote);
  writeFileSync(
    path.join(home, "gitconfig"),
    `${readFileSync(path.join(home, "gitconfig"), "utf8")}[url "${remote}"]\n\tinsteadOf = https://github.com/acme/widgets.git\n`,
  );
  sh(scratch, "git", "clone", "--quiet", "https://github.com/acme/widgets.git", repo);
  const cli = async (args: string[], extra: Record<string, string> = {}) => {
    let out = "";
    const code = await main(
      [...args, "--json"],
      { cwd: repo, env: { ...env, ...extra }, now: () => 1_900_000_000_000, run: spawnRun },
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
  return { repo, remote, sh, cli };
}

describe("first-run bootstrap", () => {
  test("start on an empty remote says how to bootstrap instead of a raw git error", async () => {
    const { repo, cli } = emptyRepository();
    writeFileSync(path.join(repo, "comforge.config.json"), JSON.stringify(baseConfig()));
    const r = await cli(["start", "DEMO-001", "--issue", "1"], { ACME_TOKEN: TOKEN });
    expect([r.code, r.json.error]).toEqual([2, "config-missing"]);
    expect(r.json.message).toContain("origin/main does not exist yet");
    expect(r.json.detail.bootstrap).toEqual(
      expect.arrayContaining([expect.stringContaining("comforge init --governed")]),
    );
  });

  test("doctor: healthy but not ready on an empty remote, with the owner's next actions", async () => {
    const { repo, cli } = emptyRepository();
    writeFileSync(path.join(repo, "comforge.config.json"), JSON.stringify(baseConfig()));
    const r = await cli(["doctor"]);
    expect(r.json.ok).toBe(true);
    expect(r.json.lifecycle.ready).toBe(false);
    expect(r.json.lifecycle.blockers.map((b: { id: string }) => b.id)).toEqual([
      "trusted-config",
      "credential",
    ]);
    expect(r.json.lifecycle.notes).toEqual(
      expect.arrayContaining([expect.stringContaining("issues:create")]),
    );
  });

  test("doctor: ready once the configuration is on the base branch and the credential is set", async () => {
    world = createWorld();
    const r = await world.cli(["doctor"]);
    expect(r.json.lifecycle).toMatchObject({ ready: true, blockers: [] });
  });

  test("doctor names a missing authorization as a blocker", async () => {
    world = createWorld({
      config: baseConfig({ security: { credentials: { source: "env", variable: "ACME_TOKEN" } } }),
    });
    const r = await world.cli(["doctor"]);
    expect(r.json.lifecycle.ready).toBe(false);
    expect(r.json.lifecycle.blockers.map((b: { id: string }) => b.id)).toEqual(["authorization"]);
  });

  test("init --governed proposes valid governance sections and grants nothing", async () => {
    const { repo, cli, sh } = emptyRepository();
    mkdirSync(path.join(repo, "context"));
    writeFileSync(path.join(repo, "context", "routing.json"), "{}\n");
    const plan = await cli(["init", "--governed"]);
    expect(plan.code).toBe(0);
    expect(plan.json.written).toBe(false);
    const content = plan.json.content;
    expect(content.specification).toMatchObject({
      required: true,
      digestScheme: "widgets-spec/v1",
    });
    expect(content.completion.scheme).toBe("widgets-completion/v1");
    expect(content.context).toEqual({ manifest: "context/routing.json" });
    expect(content.security).toBeUndefined();
    expect(plan.json.ownerDecisions.join("\n")).toContain("issues:update");
    const written = await cli(["init", "--governed", "--write"]);
    expect(written.json.written).toBe(true);
    const config = parseConfig(
      readFileSync(path.join(repo, "comforge.config.json"), "utf8"),
      "comforge.config.json",
    );
    expect(config.security.capabilities).toEqual([
      "pulls:create",
      "pulls:update",
      "issues:comment",
    ]);
    expect(config.security.authorization ?? null).toBeNull();
    // Nothing was committed or pushed.
    expect(sh(repo, "git", "status", "--porcelain")).toContain("comforge.config.json");
    expect(
      spawnRun("git", ["rev-parse", "--verify", "HEAD"], { cwd: repo, env: {} }).status,
    ).not.toBe(0);
  });
});
