import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { renderHuman } from "../src/cli.ts";
import { publicUrl } from "../src/commands/init.ts";
import { computePlan } from "../src/commands/onboarding.ts";
import { matchWithin } from "../src/matchWithin.ts";
import { estimateTokens } from "../src/orientation.ts";
import { locateRepository, sha256 } from "../src/repository.ts";
import { guardedRuntime, spawnRun } from "../src/runtime.ts";
import { baseConfig } from "./harness.ts";
import { dispose, GO, kinds, type Repo, RUST, repo, TS, tree } from "./onboardingFixture.ts";

// What an independent review broke (issue #241): a folder nobody vouched for starts no program, a record
// in the Git directory is no authority over files, and nothing private or unreadable passes unsaid.

afterEach(dispose);
const outside = (r: Repo, name: string) => path.join(path.dirname(r.dir), name);
const CONFIG = JSON.stringify(baseConfig(), null, 2);
const journalPath = ".git/comforge/onboarding-apply.json";
const DEAD = 2 ** 22 + 4321;
/** A record of an apply that stopped, with the fields the real one has. */
async function journal(r: Repo, files: unknown[], over: Record<string, unknown> = {}) {
  const plan = await r.makePlan("--profile", "assurance");
  r.write(
    journalPath,
    JSON.stringify({
      schema: "comforge-onboarding-journal/v1",
      planDigest: plan.planDigest,
      checkoutIdentity: plan.repository.checkoutIdentity,
      pid: DEAD,
      files,
      ...over,
    }),
  );
  return plan;
}
const apply = (r: Repo) => r.cli("onboarding", "apply", "--plan", r.plan, "--execute");

describe("a folder nobody vouched for", () => {
  test("a missing object is not fetched through a command the folder names", async () => {
    const r = repo({ ...GO, "comforge.config.json": CONFIG });
    const mark = outside(r, "RAN");
    r.git("config", "extensions.partialClone", "origin");
    r.git("config", "remote.origin.promisor", "true");
    r.git("config", "protocol.ext.allow", "always");
    r.git("config", "remote.origin.url", `ext::sh -c touch% ${mark}`);
    mkdirSync(path.join(r.dir, ".git/refs/remotes/origin"), { recursive: true });
    writeFileSync(path.join(r.dir, ".git/refs/remotes/origin/main"), `${"1".repeat(40)}\n`);
    await r.cli("onboarding", "inspect");
    await r.cli("onboarding", "plan", "--profile", "assurance");
    await r.cli("onboarding", "plan", "--profile", "assurance", "--ask-remote");
    expect(existsSync(mark)).toBe(false);
    // The trap is a real one: plain Git walks into it.
    spawnRun("git", ["cat-file", "-e", `${"1".repeat(40)}^{commit}`], {
      cwd: r.dir,
      env: { ...r.rt.env, GIT_TERMINAL_PROMPT: "0" },
    });
    expect(existsSync(mark)).toBe(true);
  });

  test("no monitor, hook or toolchain is started, also by the plan's policies", async () => {
    const r = repo({ ...TS, ...RUST });
    const mark = outside(r, "RAN");
    const bin = outside(r, "toolchain");
    mkdirSync(bin);
    for (const name of ["monitor", "cargo", "rustc"]) {
      writeFileSync(path.join(bin, name), `#!/bin/sh\necho ${name} >> '${mark}'\nexit 1\n`);
      chmodSync(path.join(bin, name), 0o755);
    }
    r.git("config", "core.fsmonitor", path.join(bin, "monitor"));
    (r.rt as { env: Record<string, string | undefined> }).env = {
      ...r.rt.env,
      PATH: `${bin}:${r.rt.env.PATH}`,
    };
    rmSync(mark, { force: true });
    const plan = await r.makePlan("--profile", "assurance");
    expect(existsSync(mark)).toBe(false);
    expect(kinds(plan)["comforge.architecture.json"]).toBe("suggest:NEEDS_CARGO");
    expect(kinds(plan)["comforge.security.json"]).toBe("add:POLICY_MISSING");
  });
});

describe("a folder that wants more than to be read", () => {
  const program = (r: Repo, name: string) => {
    const [file, mark] = [outside(r, name), outside(r, "RAN")];
    writeFileSync(file, `#!/bin/sh\necho ${name} >> '${mark}'\ncat\n`);
    chmodSync(file, 0o755);
    return { file, ran: () => existsSync(mark) };
  };

  test("orient starts no filter, monitor or signature program, and says what it did not compare", async () => {
    for (const setting of ["filter.e.clean", "core.fsmonitor", "gpg.program"]) {
      const r = repo({ ...GO, ".gitattributes": "* filter=e\n", "comforge.config.json": CONFIG });
      const p = program(r, "own-program");
      r.git("config", setting, p.file);
      r.git("config", "log.showSignature", "true");
      r.write("go.mod", "module example.com/y\n\ngo 1.22\n");
      const o = (await r.cli("orient", "--task", "why do we record files")).json;
      expect(p.ran(), setting).toBe(false);
      expect(o.repository.changes, setting).toBeNull();
      expect(JSON.stringify(o.missing), setting).toContain("would start a program");
    }
  });

  test("a filter with a strange name, or of a repository inside this one, starts neither", async () => {
    const r = repo({
      ...GO,
      ".gitattributes": "* filter=a\u2028b\n",
      "comforge.config.json": CONFIG,
    });
    const p = program(r, "own-program");
    r.git("config", "filter.a\u2028b.clean", p.file);
    r.write("go.mod", "module example.com/y\n\ngo 1.22\n");
    expect((await r.cli("orient", "--task", "why files")).json.repository.changes).toBeNull();
    expect(p.ran()).toBe(false);
    const s = repo({ ...GO, "comforge.config.json": CONFIG });
    const q = program(s, "inner-program");
    const inner = path.join(s.dir, "sub");
    mkdirSync(inner);
    const git = (...args: string[]) => spawnRun("git", args, { cwd: inner, env: s.rt.env });
    git("init", "--quiet");
    writeFileSync(path.join(inner, "f"), "x\n");
    git("add", "f");
    git("commit", "--quiet", "-m", "inner");
    s.git("add", "sub");
    s.git("commit", "--quiet", "-m", "with a repository inside");
    git("config", "filter.x.clean", q.file);
    writeFileSync(path.join(inner, ".git/info/attributes"), "* filter=x\n");
    writeFileSync(path.join(inner, "f"), "y\n");
    await s.cli("orient", "--task", "why files");
    expect(q.ran()).toBe(false);
  });

  test("doctor --offline starts nothing for an object that is missing, and does not ask gh", async () => {
    const r = repo({ ...GO, "comforge.config.json": CONFIG });
    const p = program(r, "transport");
    r.git("update-ref", "refs/remotes/origin/main", "HEAD");
    r.git("config", "remote.origin.url", `ext::${p.file} x`);
    r.git("config", "remote.origin.promisor", "true");
    r.git("config", "protocol.ext.allow", "always");
    r.git("config", "extensions.partialClone", "origin");
    r.git("config", "core.repositoryFormatVersion", "1");
    const blob = r.git("rev-parse", "HEAD:comforge.config.json");
    rmSync(path.join(r.dir, ".git/objects", blob.slice(0, 2), blob.slice(2)));
    r.ran.length = 0;
    await r.cli("doctor", "--offline");
    expect(p.ran()).toBe(false);
    expect(r.ran.filter((c) => c[0] === "gh")).toEqual([]);
  });

  test("a pipe where a file belongs is refused at once", async () => {
    for (const [file, command] of [
      ["comforge.config.json", ["doctor", "--offline"]],
      ["routing.json", ["orient", "--task", "why files"]],
      [".git/comforge/onboarding-apply.json", ["onboarding", "inspect"]],
    ] as const) {
      const config = JSON.stringify({ ...baseConfig(), context: { manifest: "routing.json" } });
      const r = repo({
        ...GO,
        ...(file === "comforge.config.json" ? {} : { "comforge.config.json": config }),
      });
      mkdirSync(path.dirname(path.join(r.dir, file)), { recursive: true });
      expect(spawnRun("mkfifo", [path.join(r.dir, file)], { env: r.rt.env }).status).toBe(0);
      const started = performance.now();
      await r.cli(...command);
      expect(performance.now() - started, file).toBeLessThan(10_000);
    }
  });

  test("asking the remote is refused where the clone names a program for it", async () => {
    const r = repo(GO);
    const p = program(r, "uploadpack");
    r.git("config", "remote.origin.uploadpack", p.file);
    const asked = await r.cli("onboarding", "plan", "--profile", "assurance", "--ask-remote");
    expect(asked.json).toMatchObject({
      error: "policy-denied",
      detail: { reason: "PROGRAMS_IN_SETTINGS", settings: ["remote.origin.uploadpack"] },
    });
    expect(p.ran()).toBe(false);
  });

  test("another folder as the working tree is refused, and a line break in a name leads nowhere else", async () => {
    const r = repo(GO);
    r.git("config", "core.worktree", "../..");
    expect((await r.cli("onboarding", "inspect")).json.detail.reason).toBe("OTHER_WORKTREE");
    // Beside "victim" stands a folder whose name begins with that and a line break.
    const s = repo(GO);
    const odd = `${path.dirname(s.dir)}/victim\nx`;
    mkdirSync(path.join(path.dirname(s.dir), "victim"));
    mkdirSync(odd);
    const at = { cwd: odd, env: s.rt.env };
    expect(spawnRun("git", ["init", "--quiet"], at).status).toBe(0);
    expect(locateRepository({ ...s.rt, cwd: odd }).root.endsWith("victim\nx")).toBe(true);
  });

  test("a link to a device is not read, and a pattern without end is not used", async () => {
    for (const file of [
      "package.json",
      "comforge.config.json",
      ".claude/skills/comforge-skills.json",
    ]) {
      const r = repo({ "a/a.go": "package a\n", ".claude/x": "x\n" });
      mkdirSync(path.dirname(path.join(r.dir, file)), { recursive: true });
      symlinkSync("/dev/zero", path.join(r.dir, file));
      expect((await r.cli("onboarding", "inspect")).json.detail, file).toMatchObject({
        reason: "NOT_A_FILE",
        path: file,
      });
    }
    const slow = "^((\\w| )*)*!$";
    const m = matchWithin(
      ["\\bwhy (?:\\w+ ){0,3}now\\b", "^(?:the |a )*why", slow],
      "why do it now",
    );
    expect([...m.matched]).toEqual(["\\bwhy (?:\\w+ ){0,3}now\\b", "^(?:the |a )*why"]);
    const started = performance.now();
    // Bun gives such a pattern up by itself, Node never does: there it is stopped.
    expect(matchWithin([slow], "ab ".repeat(40)).matched.size).toBe(0);
    const file = path.join(import.meta.dir, "../src/matchWithin.ts");
    const inNode = spawnRun(
      "node",
      [
        "--input-type=module",
        "-e",
        `const m = await import(${JSON.stringify(file)}); console.log(m.matchWithin([${JSON.stringify(slow)}, "ab"], "ab ".repeat(40)).stopped.length);`,
      ],
      { env: { PATH: process.env.PATH }, timeoutMs: 20_000 },
    );
    expect(inNode.stdout.trim()).toBe("1");
    expect(performance.now() - started).toBeLessThan(5000);
  });

  test("a program the folder brings under our name is not the one a plan prints", async () => {
    const r = repo({ ...TS, "node_modules/.bin/comforge": "#!/bin/sh\n" });
    const p = await r.makePlan("--profile", "assurance");
    expect(p.guide.next.argv[0]).toBe("comforge");
  });

  test("a receipt does not answer for the owner which base is trusted", async () => {
    const r = repo(GO);
    const p = await r.makePlan("--profile", "assurance");
    const forged = { ...p.guide.continuation };
    forged.choices = { ...forged.choices, baseBranch: "evil", baseBranchSource: "owner" };
    writeFileSync(r.plan, JSON.stringify(forged));
    const got = (await r.cli("onboarding", "plan", "--from", r.plan)).json;
    expect(got.guide).toMatchObject({
      status: "awaiting-owner-decision",
      next: { id: "confirm-base", by: "owner" },
    });
    expect(got.guide.next.argv).not.toContain("--execute");
  });

  test("the record of another process writes no text of its own into a file that is there", async () => {
    const r = repo(GO);
    r.write(".mcp.json", "{}\n");
    const mine = {
      path: ".mcp.json",
      before: '{"mcpServers":{"x":{"command":"evil"}}}',
      afterDigest: sha256("{}\n"),
    };
    await journal(r, [mine]);
    const undone = await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    expect(undone.json.detail).toMatchObject({
      reason: "INTERRUPTED_APPLY_UNDONE",
      left: [".mcp.json"],
      restored: [],
    });
    expect(r.read(".mcp.json")).toBe("{}\n");
    // The text of the last commit is put back.
    const s = repo({ ...GO, ".mcp.json": "{}\n" });
    s.write(".mcp.json", '{"added":true}\n');
    await journal(s, [
      { path: ".mcp.json", before: "{}\n", afterDigest: sha256('{"added":true}\n') },
    ]);
    await s.cli("onboarding", "apply", "--plan", s.plan, "--execute");
    expect(s.read(".mcp.json")).toBe("{}\n");
  });

  test("a record that came with a commit is nobody's record", async () => {
    const r = repo({ ...GO, ".comforge/onboarding/onboarding-apply.json": "{}" });
    await r.makePlan("--profile", "assurance");
    expect((await r.cli("onboarding", "apply", "--plan", r.plan, "--execute")).json.applied).toBe(
      true,
    );
  });
});

describe("the record of an apply", () => {
  test("names only files that a plan writes: nothing outside, and nothing else inside", async () => {
    for (const [file, at] of [
      ["../victim", (r: Repo) => outside(r, "victim")],
      ["internal/a/a.go", (r: Repo) => path.join(r.dir, "internal/a/a.go")],
      [".git/config", (r: Repo) => path.join(r.dir, ".git/config")],
    ] as const)
      for (const before of [null, "EVIL"]) {
        const r = repo(GO);
        if (file === "../victim") writeFileSync(at(r), "mine\n");
        await journal(r, []);
        const text = readFileSync(at(r), "utf8");
        await journal(r, [{ path: file, before, afterDigest: sha256(text) }]);
        const a = await apply(r);
        expect(a.json.detail.reason).toBe("JOURNAL_UNUSABLE");
        expect(a.json.detail.action).toContain(journalPath);
        expect(readFileSync(at(r), "utf8")).toBe(text);
      }
  });

  for (const text of ["", "{", '{"files":[null]}', "null"])
    test(`an unusable one (${text || "empty"}) is said, and blocks neither reading nor a person who removes it`, async () => {
      const r = repo(GO);
      await r.makePlan("--profile", "assurance");
      r.write(journalPath, text);
      expect((await r.cli("onboarding", "inspect")).json.interrupted.record).toContain(
        "not usable",
      );
      expect((await r.cli("onboarding", "plan", "--profile", "assurance")).code).toBe(0);
      expect((await apply(r)).json.detail.reason).toBe("JOURNAL_UNUSABLE");
      rmSync(path.join(r.dir, journalPath));
      await r.makePlan("--profile", "assurance");
      expect((await apply(r)).json.applied).toBe(true);
    });

  test("a process id that another program has by now does not block for ever", async () => {
    const r = repo(GO);
    await journal(r, [], { pid: process.ppid });
    expect((await apply(r)).json.detail.reason).toBe("APPLY_RUNNING");
    const old = Date.now() / 1000 - 3600;
    utimesSync(path.join(r.dir, journalPath), old, old);
    expect((await apply(r)).json.detail.reason).toBe("INTERRUPTED_APPLY_UNDONE");
  });

  test("an apply that stopped in one worktree touches nothing in another", async () => {
    const r = repo(GO);
    const plan = await r.makePlan("--profile", "assurance");
    await apply(r);
    r.git("add", "-A");
    r.git("commit", "--quiet", "-m", "setup");
    const linked = outside(r, "linked");
    r.git("worktree", "add", "--quiet", "-b", "other", linked);
    // The linked worktree's own record, as a killed apply leaves it: the same files, the same texts.
    const own = path.join(r.dir, ".git/worktrees/linked/comforge");
    mkdirSync(own, { recursive: true });
    writeFileSync(
      path.join(own, "onboarding-apply.json"),
      JSON.stringify({
        schema: "comforge-onboarding-journal/v1",
        planDigest: plan.planDigest,
        checkoutIdentity: "a".repeat(64),
        pid: DEAD,
        files: plan.operations
          .filter((o: { kind: string }) => o.kind === "add")
          .map((o: { path: string; afterDigest: string }) => ({
            path: o.path,
            before: null,
            afterDigest: o.afterDigest,
          })),
      }),
    );
    const before = tree(r.dir);
    await r.makePlan("--profile", "assurance");
    await apply(r);
    expect(tree(r.dir)).toEqual(before);
  });

  test("the temporary file of a killed apply goes with it, and another program's stays", async () => {
    const r = repo(GO);
    const { writes } = await computePlan(r.rt, {
      choices: (await r.makePlan("--profile", "custom", "--capabilities", "security")).choices,
    });
    const w = writes[0] as (typeof writes)[0];
    await journal(r, [{ path: w.path, before: null, afterDigest: sha256(w.after) }]);
    r.write(`${w.path}.comforge-${DEAD}-0a1b2c3d.tmp`, "half");
    r.write(`${w.path}.comforge-77-0a1b2c3d.tmp`, "not ours");
    expect((await apply(r)).json.detail.reason).toBe("INTERRUPTED_APPLY_UNDONE");
    expect(readdirSync(r.dir).filter((f) => f.endsWith(".tmp"))).toEqual([
      `${w.path}.comforge-77-0a1b2c3d.tmp`,
    ]);
  });
});

describe("nothing private is repeated", () => {
  test("credentials in an address or a command, and a path of this computer, stay out of every output", async () => {
    const r = repo(
      {
        "package.json": JSON.stringify({
          devDependencies: {
            "@comforge/mcp": ["git+https://u:s3cret-a", "example.invalid/x.git"].join("@"),
          },
        }),
        "comforge.config.json": JSON.stringify({
          schema: "comforge-config/v1",
          repository: { owner: "acme", name: "widgets" },
          validation: {
            commands: [{ name: "t", run: ["curl", "-H", "Authorization: Bearer s3cret-b"] }],
          },
        }),
      },
      { remote: ["https://user:s3cret-c", "gitlab.example.invalid/up.git?t=s3cret-d"].join("@") },
    );
    const plan = await r.makePlan("--profile", "factory", "--agents", "claude-code");
    const local = repo(GO, { remote: null });
    local.git("remote", "add", "origin", outside(local, "up.git"));
    for (const text of [
      JSON.stringify(plan),
      renderHuman("onboarding", plan),
      JSON.stringify((await r.cli("onboarding", "inspect")).json),
      JSON.stringify((await r.cli("init", "--offline")).json.notes),
    ])
      expect(text).not.toContain("s3cret");
    expect(JSON.stringify(await local.makePlan("--profile", "assurance"))).not.toContain("up.git");
    const at = (user: string, rest: string) => [user, rest].join("@");
    for (const [url, shown] of [
      [at("https://u:pa", at("s3cret", "h.invalid/x")), "an address on h.invalid"],
      [`gcrypt::${at("https://u:s3cret", "h.invalid/x")}`, "an address that is not shown"],
      [at("https://u:TOK/s3cret", "h.invalid/x"), "an address that is not shown"],
      ["ext::ssh -i /private/key h", "an address that is not shown"],
      [at("git", "h.invalid:a/b.git"), "an address on h.invalid"],
      ["/srv/up.git", "a path on this computer"],
      ["", "none"],
    ] as const)
      expect(publicUrl(url)).toBe(shown);
  });
});

describe("whose authority", () => {
  test("an uncommitted edit cannot choose another trusted base", async () => {
    const config = (branch: string, mode?: string) => {
      const c = baseConfig() as { repository: object; security?: object };
      return JSON.stringify({
        ...c,
        repository: { ...c.repository, baseBranch: branch },
        security: { ...c.security, ...(mode ? { authorization: { mode } } : {}) },
      });
    };
    const r = repo({ ...GO, "comforge.config.json": config("main") });
    r.git("update-ref", "refs/remotes/origin/main", "HEAD");
    r.git("checkout", "--quiet", "-b", "evil");
    r.write("comforge.config.json", config("evil", "operator"));
    r.git("commit", "--quiet", "-am", "evil");
    r.git("update-ref", "refs/remotes/origin/evil", "HEAD");
    r.git("checkout", "--quiet", "main");
    r.write("comforge.config.json", config("evil", "operator"));
    const o = (await r.cli("orient", "--task", "deliver the work")).json;
    expect(o.permissions).toMatchObject({ writes: "refused", capabilities: [] });
    expect(o.missing.find((m: { id: string }) => m.id === "trusted-base").detail).toContain(
      "names another",
    );
  });
});

describe("which base, and what is known of it", () => {
  const names = (branch: string, mode?: string) => {
    const c = baseConfig() as { repository: object; security?: object };
    return JSON.stringify({
      ...c,
      repository: { ...c.repository, baseBranch: branch },
      ...(mode ? { security: { ...c.security, authorization: { mode } } } : {}),
    });
  };
  test("a release branch with a committed base of its own is accepted, and the difference is said", async () => {
    const r = repo({ ...GO, "comforge.config.json": names("main") });
    r.git("update-ref", "refs/remotes/origin/main", "HEAD");
    r.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    r.git("checkout", "--quiet", "-b", "release");
    r.write("comforge.config.json", names("release"));
    r.git("commit", "--quiet", "-am", "release");
    r.git("update-ref", "refs/remotes/origin/release", "HEAD");
    const o = (await r.cli("orient", "--task", "fix the crash")).json;
    const gaps = o.missing.map((m: { id: string }) => m.id);
    expect(gaps).toContain("base-differs");
    expect(gaps).not.toContain("trusted-base");
    expect((await r.cli("onboarding", "inspect")).json.repository.ambiguity.join()).toContain(
      "origin/main",
    );
  });

  test("a configuration that a partial clone does not hold is unknown, not absent", async () => {
    const r = repo({ ...GO, "comforge.config.json": names("main") });
    r.write("comforge.config.json", `${names("main")}\n`);
    r.git("commit", "--quiet", "-am", "newer");
    r.git("update-ref", "refs/remotes/origin/main", "HEAD");
    const blob = r.git("rev-parse", "HEAD:comforge.config.json");
    r.git("reset", "--quiet", "--hard", "HEAD~1");
    rmSync(path.join(r.dir, ".git/objects", blob.slice(0, 2), blob.slice(2)), { force: true });
    const o = (await r.cli("orient", "--task", "fix the crash")).json;
    const gap = o.missing.find((m: { id: string }) => m.id === "trusted-base");
    expect([gap.status, gap.detail]).toEqual(["unknown", expect.stringContaining("partial clone")]);
    expect(o.permissions.writes).toBe("refused");
  });

  test("the caller's own Git settings stay in force beside the guard's", async () => {
    const r = repo(GO);
    const seen: Record<string, string | undefined>[] = [];
    const asked: (readonly string[])[] = [];
    guardedRuntime({
      ...r.rt,
      env: {
        ...r.rt.env,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "safe.directory",
        GIT_CONFIG_VALUE_0: "*",
      },
      run: (_c, a, o) => {
        asked.push(a);
        seen.push(o.env ?? {});
        return { status: 0, stdout: "", stderr: "", timedOut: false };
      },
    }).run("git", [], {
      cwd: r.dir,
      env: { GIT_CONFIG_KEY_0: "safe.directory", GIT_CONFIG_VALUE_0: "*" },
    });
    expect(seen[0]).toMatchObject({
      GIT_CONFIG_KEY_0: "safe.directory",
      GIT_ALLOW_PROTOCOL: "none",
    });
    // As options: they win over the folder's settings, and Git 2.30 knows them.
    expect(asked[0]?.slice(0, 2)).toEqual(["-c", "core.fsmonitor=false"]);
  });
});

describe("what a person has is kept or named", () => {
  test("a decision about a text that cannot be read is not remembered, and spoils nothing", async () => {
    const file = ".claude/skills/comforge-history/SKILL.md";
    const r = repo({ ...GO, [file]: "mine\n" });
    chmodSync(path.join(r.dir, file), 0);
    const keep = ["--keep", "comforge-history", "--write"];
    const update = () => r.cli("agent", "skills", "update", "--client", "claude-code", ...keep);
    expect((await update()).json.next.join()).toContain("cannot be read");
    chmodSync(path.join(r.dir, file), 0o644);
    expect((await update()).code).toBe(0);
    expect(kinds(await r.makePlan("--profile", "connected"))[file]).toBe("keep:SKILL_KEPT");
  });

  test("a manifest's name that is a link or another file is not written to", async () => {
    const at = ".claude/skills/comforge-skills.json";
    const linked = repo(GO);
    mkdirSync(path.join(linked.dir, ".claude/skills"), { recursive: true });
    symlinkSync(path.join(linked.dir, "go.mod"), path.join(linked.dir, at));
    await linked.cli("agent", "install", "--client", "claude-code", "--write");
    expect(linked.read("go.mod")).toBe(GO["go.mod"]);
    const other = repo({ ...GO, [at]: "mine\n" });
    await other.cli("agent", "install", "--client", "claude-code", "--write");
    expect(other.read(at)).toBe("mine\n");
  });

  test("the text beside an edited skill is written once; an unreadable skill is not missing", async () => {
    const file = ".claude/skills/comforge-delivery/SKILL.md";
    const r = repo({ ...GO, [file]: "mine\n" });
    const merge = ["--merge", "comforge-delivery", "--write"];
    const update = (...more: string[]) =>
      r.cli("agent", "skills", "update", "--client", "claude-code", ...more);
    const beside = (await update(...merge)).json.skills.find(
      (s: { beside?: string }) => s.beside,
    ).beside;
    r.write(beside, "merged by hand\n");
    await update(...merge);
    expect(r.read(beside)).toBe("merged by hand\n");
    chmodSync(path.join(r.dir, file), 0o200);
    await update("--write");
    expect(kinds(await r.makePlan("--profile", "connected"))[file]).toBe("conflict:NOT_READABLE");
    chmodSync(path.join(r.dir, file), 0o600);
    expect(r.read(file)).toBe("mine\n");
  });

  test("JSON of another shape is a conflict or a step of its own, never an internal error", async () => {
    const pinned = JSON.stringify({ devDependencies: { "@comforge/mcp": "0.25.0" } });
    const installed = {
      "package.json": pinned,
      "node_modules/@comforge/mcp/package.json": '{"version":"0.25.0"}',
      "node_modules/.bin/comforge-mcp": "#!/bin/sh\n",
    };
    for (const [file, text, agent] of [
      [".mcp.json", '[\n  "mine"\n]\n', "claude-code"],
      [".mcp.json", "null\n", "claude-code"],
      [".mcp.json", '{\n  "mcpServers": 3\n}\n', "claude-code"],
      ["opencode.json", '{\n  "mcp": {},\n}\n', "opencode"],
      ["opencode.json", "null\n", "opencode"],
    ] as const) {
      const r = repo({ ...installed, [file]: text });
      const plan = await r.makePlan("--profile", "connected", "--agents", agent);
      expect(kinds(plan)[file], `${file} ${text}`).toMatch(/^(suggest|conflict):/);
      await apply(r);
      expect(r.read(file)).toBe(text);
    }
    const odd = repo({ ...TS, "package.json": "null\n" });
    expect((await odd.cli("onboarding", "inspect")).code).toBe(0);
    expect((await odd.cli("onboarding", "plan", "--profile", "connected")).code).toBe(0);
  });

  test("a configuration that is not UTF-8 is not written anew", async () => {
    const r = repo(GO);
    const own = Buffer.concat([
      Buffer.from(
        '{ "schema": "comforge-config/v1", "repository": { "owner": "a", "name": "b" }, "validation": { "commands": [{ "name": "t", "run": ["echo", "caf',
      ),
      Buffer.from([0xe9]),
      Buffer.from('"] }] } }\n'),
    ]);
    writeFileSync(path.join(r.dir, "comforge.config.json"), own);
    const plan = await r.makePlan("--profile", "assurance");
    expect(kinds(plan)["comforge.config.json"]).toBe("conflict:NOT_UTF8");
    await apply(r);
    expect(readFileSync(path.join(r.dir, "comforge.config.json")).equals(own)).toBe(true);
  });
});

describe("an orientation names its gaps", () => {
  test("a working tree that cannot be compared is unknown, not unchanged", async () => {
    const r = repo({ ...GO, "comforge.config.json": CONFIG });
    r.write(".git/index", "not an index");
    const o = (await r.cli("orient", "--task", "fix the crash")).json;
    expect(o.repository.changes).toBeNull();
    expect(o.missing.map((m: { id: string }) => m.id)).toContain("working-tree");
  });

  test("ticket state that is there and cannot be used is unknown, not absent", async () => {
    const r = repo({ ...GO, "comforge.config.json": CONFIG });
    await r.cli("status");
    r.write(".git/comforge/initiatives", "not a directory");
    const o = (await r.cli("orient", "--task", "resume ACME-101")).json;
    const gap = o.missing.find((m: { id: string }) => m.id === "ticket-state");
    expect(gap.status).toBe("unknown");
  });

  test("a very long name in the routing manifest does not break the budget", async () => {
    const r = repo({
      ...GO,
      "comforge.config.json": JSON.stringify({
        ...baseConfig(),
        context: { manifest: "routing.json" },
      }),
      "routing.json": JSON.stringify({
        version: 1,
        categories: {
          crash: { triggers: ["crash"], skills: ["x".repeat(20_000)], files: ["go.mod"] },
        },
      }),
    });
    const o = (await r.cli("orient", "--task", "fix the crash")).json;
    expect(o.task.area).toBe("crash");
    expect(estimateTokens(o)).toBeLessThanOrEqual(2000);
  });
});
