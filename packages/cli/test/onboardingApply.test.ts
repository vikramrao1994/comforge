import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { applyOnboarding, computePlan } from "../src/commands/onboarding.ts";
import { planDigest } from "../src/onboardingPlan.ts";
import { spawnRun } from "../src/runtime.ts";
import { SKILLS, skillFile } from "../src/skills.ts";
import { dispose, GO, kinds, type Repo, repo, TS, tree } from "./onboardingFixture.ts";

// A plan writes only what was reviewed, in the repository it was reviewed for (issue #241); a failure,
// an interruption or a replay leaves nothing behind.

afterEach(dispose);

describe("apply", () => {
  test("is a check without --execute; writes the reviewed files; a replay writes nothing", async () => {
    const r = repo({ ...TS, "CLAUDE.md": "x\n" });
    const plan = await r.makePlan("--profile", "connected");
    const before = tree(r.dir);
    const dry = await r.cli("onboarding", "apply", "--plan", r.plan);
    expect(dry.json).toMatchObject({ applied: false, alreadyApplied: false });
    expect(tree(r.dir)).toEqual(before);
    const done = await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    expect(done.json.applied).toBe(true);
    const adds = plan.operations.filter((o: { kind: string }) => o.kind === "add");
    expect(done.json.written).toEqual(adds.map((o: { path: string }) => o.path));
    const after = tree(r.dir);
    expect(Object.keys(after).length).toBe(Object.keys(before).length + adds.length);
    expect(existsSync(path.join(r.dir, "RAN"))).toBe(false);
    const inode = lstatSync(path.join(r.dir, "comforge.config.json")).ino;
    const again = await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    expect(again.json).toMatchObject({ applied: false, alreadyApplied: true, written: [] });
    expect(lstatSync(path.join(r.dir, "comforge.config.json")).ino).toBe(inode);
    const next = await r.makePlan("--profile", "connected");
    expect(next.operations.filter((o: { kind: string }) => o.kind === "add")).toEqual([]);
    expect((await r.cli("onboarding", "inspect")).json.state).toBe("local-plan");
  });

  test("refuses as stale: a moved HEAD, a changed input, another checkout, an edited plan", async () => {
    const r = repo(TS);
    const stale = async (reason: string, on: Repo = r) => {
      const before = tree(on.dir);
      const a = await on.cli("onboarding", "apply", "--plan", r.plan, "--execute");
      expect([a.code, a.json.error, a.json.detail.reason]).toEqual([1, "stale", reason]);
      expect(a.json.detail.action).toBeTruthy();
      expect(tree(on.dir)).toEqual(before);
    };
    const plan = await r.makePlan("--profile", "assurance");
    await stale("OTHER_CHECKOUT", repo(TS));
    r.write(
      "package.json",
      JSON.stringify({ name: "app", scripts: { test: "other", typecheck: "x" } }),
    );
    await stale("INPUT_CHANGED");
    r.write("package.json", TS["package.json"]);
    r.git("commit", "--quiet", "--allow-empty", "-m", "moved");
    await stale("HEAD_MOVED");
    writeFileSync(
      r.plan,
      JSON.stringify({ ...plan, choices: { ...plan.choices, profile: "factory" } }),
    );
    await stale("PLAN_EDITED");
    // A plan whose digest was made to fit is still not what the repository says.
    const { planDigest: _d, ...rest } = await r.makePlan("--profile", "assurance");
    rest.operations[0].rationale = "nothing to see";
    writeFileSync(r.plan, JSON.stringify({ ...rest, planDigest: planDigest(rest) }));
    await stale("PROPOSAL_CHANGED");
    // The source itself decides the architecture policy: a new import makes it another proposal.
    await r.makePlan("--profile", "assurance");
    r.write("src/a/index.ts", 'import { b } from "../b/index.ts";\nexport const a = b;\n');
    await stale("PROPOSAL_CHANGED");
    const said = (await r.cli("onboarding", "apply", "--plan", r.plan)).json.detail.changed;
    expect(said.map((c: { path: string }) => c.path)).toContain("comforge.architecture.json");
  });

  test("a place that cannot be written is found before anything is, and named with a way out", async () => {
    const r = repo({ ...GO, "CLAUDE.md": "x\n", ".claude/settings.json": "{}\n" });
    await r.makePlan("--profile", "connected");
    const before = tree(r.dir);
    chmodSync(path.join(r.dir, ".claude"), 0o500);
    const a = await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    chmodSync(path.join(r.dir, ".claude"), 0o700);
    expect([a.code, a.json.error, a.json.detail.reason]).toEqual([3, "io", "NOT_WRITABLE"]);
    expect(a.json.detail.paths.every((f: string) => f.startsWith(".claude/skills/"))).toBe(true);
    expect(a.json.detail.action).toContain("in a terminal of their own");
    expect(tree(r.dir)).toEqual(before);
  });

  test("a protected Git directory does not stop a setup, and its record leaves nothing behind", async () => {
    const r = repo(GO);
    await r.makePlan("--profile", "assurance");
    chmodSync(path.join(r.dir, ".git"), 0o500);
    let record: string[] = [];
    const done = await applyOnboarding(r.rt, {
      plan: r.plan,
      execute: true,
      beforeWrite: () => {
        record = readdirSync(path.join(r.dir, ".comforge/onboarding")).sort();
      },
    }).finally(() => chmodSync(path.join(r.dir, ".git"), 0o700));
    expect(done.result.applied).toBe(true);
    expect(record).toEqual([".gitignore", "onboarding-apply.json"]);
    expect(existsSync(path.join(r.dir, ".comforge"))).toBe(false);
  });

  test("a plan comes through a pipe as well", async () => {
    const r = repo(GO);
    await r.makePlan("--profile", "assurance");
    const cli = path.join(import.meta.dir, "../src/cli.ts");
    for (const from of ["-", "/dev/stdin"]) {
      const run = spawnRun(
        "sh",
        [
          "-c",
          `cat "$1" | "$2" "$3" onboarding apply --plan ${from} --json`,
          "sh",
          r.plan,
          process.execPath,
          cli,
        ],
        { cwd: r.dir, env: r.rt.env },
      );
      expect([from, JSON.parse(run.stdout || run.stderr).wouldWrite?.length]).toEqual([from, 4]);
    }
  });

  test("a malformed plan file is a usage error", async () => {
    const r = repo(GO);
    const plan = await r.makePlan("--profile", "assurance");
    for (const text of [
      "",
      "[]",
      "{",
      JSON.stringify({ ...plan, extra: 1 }),
      JSON.stringify({ ...plan, operations: [{ ...plan.operations[0], path: "../x" }] }),
    ]) {
      writeFileSync(r.plan, text);
      expect((await r.cli("onboarding", "apply", "--plan", r.plan, "--execute")).code).toBe(2);
    }
  });

  test("never writes through a symlink, also one that appears during the apply", async () => {
    const r = repo({ ...GO, "CLAUDE.md": "x\n" });
    const outside = path.join(path.dirname(r.dir), "outside");
    mkdirSync(outside);
    mkdirSync(path.join(r.dir, ".claude"));
    symlinkSync(outside, path.join(r.dir, ".claude", "skills"));
    const plan = await r.makePlan("--profile", "connected");
    expect(kinds(plan)[".claude/skills/comforge-history/SKILL.md"]).toBe("conflict:SYMLINK");
    await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    expect(readdirSync(outside)).toEqual([]);

    const s = repo({ ...GO, "CLAUDE.md": "x\n" });
    await s.makePlan("--profile", "connected");
    const before = tree(s.dir);
    const target = path.join(path.dirname(s.dir), "outside");
    mkdirSync(target);
    await expect(
      applyOnboarding(s.rt, {
        plan: s.plan,
        execute: true,
        beforeWrite: (p) => {
          if (p.startsWith(".claude") && !existsSync(path.join(s.dir, ".claude")))
            symlinkSync(target, path.join(s.dir, ".claude"));
        },
      }),
    ).rejects.toMatchObject({ code: "conflict", detail: { reason: "SYMLINK" } });
    expect(readdirSync(target)).toEqual([]);
    rmSync(path.join(s.dir, ".claude"));
    expect(tree(s.dir)).toEqual(before);
  });

  for (let n = 0; n < 4; n++)
    test(`a failure at write ${n + 1} of 4 leaves the repository as it was`, async () => {
      const own = `${JSON.stringify(
        {
          schema: "comforge-config/v1",
          repository: { owner: "acme", name: "widgets", baseBranch: "main", remote: "origin" },
          validation: { commands: [{ name: "mine", run: ["make", "check"] }] },
        },
        null,
        2,
      )}
`;
      const r = repo({ ...GO, "comforge.config.json": own });
      const plan = await r.makePlan("--profile", "assurance");
      expect(Object.values(kinds(plan)).filter((k) => k.startsWith("add:"))).toHaveLength(4);
      const before = tree(r.dir);
      let at = 0;
      const failing = applyOnboarding(r.rt, {
        plan: r.plan,
        execute: true,
        beforeWrite: () => {
          if (at++ === n) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
        },
      });
      await expect(failing).rejects.toMatchObject({ code: "io", detail: { reason: "ENOSPC" } });
      expect(tree(r.dir)).toEqual(before);
      expect(existsSync(path.join(r.dir, ".git", "comforge", "onboarding-apply.json"))).toBe(false);
    });

  test("a file the person makes during the apply is kept, and the rest is undone", async () => {
    const r = repo(GO);
    await r.makePlan("--profile", "assurance");
    const failing = applyOnboarding(r.rt, {
      plan: r.plan,
      execute: true,
      beforeWrite: (p) => {
        if (p === "comforge.security.json") r.write(p, "mine\n");
      },
    });
    await expect(failing).rejects.toMatchObject({
      code: "conflict",
      detail: { reason: "INPUT_CHANGED" },
    });
    expect(Object.keys(tree(r.dir)).sort()).toEqual([
      "comforge.security.json",
      "go.mod",
      "internal/a/a.go",
    ]);
    expect(r.read("comforge.security.json")).toBe("mine\n");
  });

  test("an apply that was killed is undone by the next one, without a file the person edited since", async () => {
    const r = repo(GO);
    const plan = await r.makePlan("--profile", "assurance");
    const { writes } = await computePlan(r.rt, { choices: plan.choices });
    const [first, second] = writes as [(typeof writes)[0], (typeof writes)[0]];
    r.write(first.path, first.after);
    r.write(second.path, `${second.after}edited\n`);
    const digests = Object.fromEntries(
      plan.operations.map((o: { path: string; afterDigest: string }) => [o.path, o.afterDigest]),
    );
    const journal = {
      schema: "comforge-onboarding-journal/v1",
      planDigest: plan.planDigest,
      checkoutIdentity: plan.repository.checkoutIdentity,
      pid: 2 ** 22 + 12345,
      files: writes.map((w) => ({ path: w.path, before: w.before, afterDigest: digests[w.path] })),
    };
    r.write(".git/comforge/onboarding-apply.json", JSON.stringify(journal));
    expect((await r.cli("onboarding", "inspect")).json.interrupted.files).toHaveLength(
      writes.length,
    );
    const next = await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    expect(next.json.detail).toMatchObject({
      reason: "INTERRUPTED_APPLY_UNDONE",
      restored: [first.path],
      left: [second.path],
    });
    expect(existsSync(path.join(r.dir, first.path))).toBe(false);
    expect(existsSync(path.join(r.dir, second.path))).toBe(true);
    // One that still runs is not disturbed.
    r.write(
      ".git/comforge/onboarding-apply.json",
      JSON.stringify({ ...journal, pid: process.ppid }),
    );
    expect(
      (await r.cli("onboarding", "apply", "--plan", r.plan, "--execute")).json.detail.reason,
    ).toBe("APPLY_RUNNING");
  });
});

describe("agent skills", () => {
  const RELEASED_HISTORY_DIGEST_OWNER = "comforge-history";
  test("an unedited older skill is updated, an edited one waits for a decision, uninstall removes only ours", async () => {
    const r = repo(GO);
    await r.cli("agent", "install", "--client", "claude-code", "--write");
    const file = (n: string) => `.claude/skills/${n}/SKILL.md`;
    r.write(file("comforge-delivery"), "mine\n");
    r.write(".claude/skills/team/SKILL.md", "ours\n");
    const status = (await r.cli("agent", "skills", "status", "--client", "claude-code")).json;
    expect(status.manifest).toBe("present");
    expect(status.skills.find((s: { name: string }) => s.name === "comforge-delivery").state).toBe(
      "customized",
    );
    const preview = (await r.cli("agent", "skills", "update", "--client", "claude-code")).json;
    expect([preview.written, preview.next[0]]).toEqual([
      false,
      expect.stringContaining("comforge-delivery"),
    ]);
    await r.cli("agent", "skills", "update", "--client", "claude-code", "--write");
    expect(r.read(file("comforge-delivery"))).toBe("mine\n");
    const beside = (
      await r.cli(
        "agent",
        "skills",
        "update",
        "--client",
        "claude-code",
        "--merge",
        "comforge-delivery",
        "--write",
      )
    ).json;
    expect(r.read(file("comforge-delivery"))).toBe("mine\n");
    expect(beside.files[0]).toContain("SKILL.md.comforge-");
    const gone = (await r.cli("agent", "skills", "uninstall", "--client", "claude-code", "--write"))
      .json;
    expect(gone.files).toHaveLength(SKILLS.length - 1);
    expect(r.read(file("comforge-delivery"))).toBe("mine\n");
    expect(r.read(".claude/skills/team/SKILL.md")).toBe("ours\n");
    expect(existsSync(path.join(r.dir, file(RELEASED_HISTORY_DIGEST_OWNER)))).toBe(false);
    await r.cli(
      "agent",
      "skills",
      "update",
      "--client",
      "claude-code",
      "--replace",
      "comforge-delivery",
      "--write",
    );
    expect(r.read(file("comforge-delivery"))).toBe(
      skillFile(SKILLS.find((s) => s.name === "comforge-delivery") as (typeof SKILLS)[0]),
    );
  });

  test("an edited skill is called edited, and a decision to keep it holds until it is edited again", async () => {
    const file = ".claude/skills/comforge-history/SKILL.md";
    const r = repo({ ...GO, [file]: "mine\n" });
    await r.makePlan("--profile", "connected");
    await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    const skills = (await r.cli("onboarding", "inspect")).json.observations.find(
      (o: { kind: string }) => o.kind === "skills",
    );
    expect(skills.reasonCode).toBe("SKILLS_EDITED");
    await r.cli(
      "agent",
      "skills",
      "update",
      "--client",
      "claude-code",
      "--keep",
      "comforge-history",
      "--write",
    );
    expect(kinds(await r.makePlan("--profile", "connected"))[file]).toBe("keep:SKILL_KEPT");
    r.write(file, "mine, again\n");
    expect(kinds(await r.makePlan("--profile", "connected"))[file]).toBe(
      "conflict:SKILL_CUSTOMIZED",
    );
    expect(r.read(file)).toBe("mine, again\n");
  });

  test("one decision per skill, only for skills that exist", async () => {
    const r = repo(GO);
    for (const args of [
      ["--keep", "nope"],
      ["--keep", "comforge-history", "--replace", "comforge-history"],
    ])
      expect((await r.cli("agent", "skills", "update", "--client", "codex", ...args)).code).toBe(2);
    expect(
      (await r.cli("agent", "install", "--client", "codex", "--keep", "comforge-history")).code,
    ).toBe(2);
  });
});
