/** What a first-time developer and their agent ran into (issue #241, R1's independent review). */
import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { baseConfig } from "./harness.ts";
import { dispose, GO, kinds, type Repo, repo, TS } from "./onboardingFixture.ts";

afterEach(dispose);
const args = (next: { argv: string[] }) => next.argv.slice(next.argv.indexOf("onboarding"));
const text = async (r: Repo, ...a: string[]) => {
  const { main } = await import("../src/cli.ts");
  let out = "";
  const take = (t: string) => {
    out += t;
  };
  await main(a, r.rt, { out: take, err: take });
  return out;
};

describe("the printed command", () => {
  test("is the program that made the plan: a comforge of this computer, or its own place, never what a folder brings", async () => {
    const r = repo({
      ...TS,
      "node_modules/.bin/comforge": "#!/bin/sh\n",
      "node_modules/@comforge/cli/package.json": "{}",
      ".npmrc": "script-shell=./x\n",
    });
    const first = async () =>
      (await r.makePlan("--profile", "assurance")).guide.next.argv.slice(0, 2) as string[];
    expect((await first())[0]).toBe("comforge");
    // Only the directories that npx and scripts put on PATH, and the folder's own: none lasts.
    const kept = (r.rt.env.PATH ?? "")
      .split(":")
      .filter((d) => !d.endsWith("/bin") || d === "/usr/bin" || d === "/bin");
    Object.assign(r.rt.env, {
      PATH: [`${r.dir}/node_modules/.bin`, "/x/_npx/1/node_modules/.bin", ...kept].join(":"),
    });
    const [runtime, file] = await first();
    expect(runtime).toBe(process.execPath);
    expect(path.isAbsolute(file as string)).toBe(true);
    expect(file).not.toContain(r.dir);
  });
});

describe("answers", () => {
  test("no agent is an answer: the plan goes on without asking again", async () => {
    const r = repo(TS);
    const p = await r.makePlan("--profile", "connected", "--agents", "none");
    expect(p.unresolved.map((u: { id: string }) => u.id)).not.toContain("agents");
    expect(p.guide.status).toBe("ready-to-apply-local");
    expect((await r.cli(...args(p.guide.next))).json.applied).toBe(true);
  });

  test("the base the checkout shows is named in the plan, not asked for; another one than configured is refused", async () => {
    const r = repo(GO);
    const p = await r.makePlan("--profile", "assurance");
    expect(p.unresolved).toEqual([]);
    expect(p.operations[0].rationale).toContain("the trusted base branch is main");
    expect(p.notes.join("\n")).toContain("--base-branch NAME");
    await r.cli(...args(p.guide.next));
    const other = await r.cli(
      "onboarding",
      "plan",
      "--profile",
      "assurance",
      "--base-branch",
      "develop",
    );
    expect(other.json).toMatchObject({ error: "conflict", detail: { reason: "BASE_CONFIGURED" } });
  });
});

describe("what is said to be there", () => {
  test("a second setup is a draft until it is on the base branch, however trusted the first one is", async () => {
    const r = repo({ ...TS, "comforge.config.json": JSON.stringify(baseConfig(), null, 2) });
    r.git("update-ref", "refs/remotes/origin/main", "HEAD");
    r.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    const p = await r.makePlan("--profile", "connected", "--agents", "claude-code");
    expect((await r.cli(...args(p.guide.next))).json.applied).toBe(true);
    const verify = (i: { stages: { id: string; state: string; detail: string }[] }) =>
      i.stages.find((s) => s.id === "verify");
    const now = (await r.cli("onboarding", "inspect")).json;
    expect(now.status).toBe("applied-local-draft");
    expect(verify(now)).toMatchObject({ state: "open", reasonCode: "DRAFT_FILES" });
    expect(now.next.join(" ")).toContain("commits them");
    r.git("add", "-A");
    r.git("commit", "--quiet", "-m", "adopt");
    expect((await r.cli("onboarding", "inspect")).json.status).toBe("applied-local-draft");
    r.git("update-ref", "refs/remotes/origin/main", "HEAD");
    const merged = (await r.cli("onboarding", "inspect")).json;
    expect(verify(merged)?.state).toBe("done");
    expect(merged.status).not.toBe("applied-local-draft");
    // Only behind the base: nothing here is a draft.
    r.git("checkout", "--quiet", "--detach", "HEAD~1");
    expect((await r.cli("onboarding", "inspect")).json.status).not.toBe("applied-local-draft");
  });

  test("policies without a configuration are something, and a broken configuration is not a missing one", async () => {
    const r = repo(TS, { remote: "https://gitlab.com/acme/widgets.git" });
    const p = await r.makePlan("--profile", "assurance");
    const config = p.operations.find((o: { path: string }) => o.path === "comforge.config.json");
    expect(config).toMatchObject({ kind: "suggest", command: null });
    expect(config.rationale).toContain("the remote origin is not on GitHub");
    await r.cli(...args(p.guide.next));
    const i = (await r.cli("onboarding", "inspect")).json;
    expect(i.status).toBe("applied-local-draft");
    expect(i.stages[1].detail).toContain("Policies are here");
    r.write("comforge.config.json", '{ "schema": "comforge-conf');
    const broken = (await r.cli("onboarding", "inspect")).json;
    expect(broken.status).toBe("conflict");
    expect(broken.stages[1].detail).toContain("is not valid");
  });

  test("people read what the configuration runs, the notes, the status, and whether a receipt still holds", async () => {
    const r = repo(TS);
    const p = await r.makePlan("--profile", "assurance");
    const plan = await text(r, "onboarding", "plan", "--profile", "assurance");
    expect(plan).toMatch(/validation runs: .*architecture, hygiene/);
    expect(plan).toContain("fetch their own packages with npx");
    expect(plan).toContain("to know:");
    expect(await text(r, "onboarding", "inspect")).toContain("status: ");
    writeFileSync(r.plan, JSON.stringify(p.guide.continuation));
    r.git("commit", "--quiet", "--allow-empty", "-m", "later");
    const from = await text(r, "onboarding", "plan", "--from", r.plan);
    expect(from).toContain("this is another plan: review it as a new one (HEAD_MOVED)");
  });

  test("OpenCode beside Claude Code: one place for the skills, and every command says the same of it", async () => {
    const r = repo(TS);
    const p = await r.makePlan("--profile", "connected", "--agents", "claude-code,opencode");
    expect(Object.keys(kinds(p)).filter((f) => f.startsWith(".agents"))).toEqual([]);
    await r.cli(...args(p.guide.next));
    const s = await r.cli("agent", "skills", "status", "--client", "opencode");
    expect(JSON.stringify(s.json)).not.toContain('"missing"');
  });

  test("orientation looks at the skills of the agent that asks", async () => {
    const r = repo({
      ...TS,
      "comforge.config.json": JSON.stringify(baseConfig(), null, 2),
      "CLAUDE.md": "# x\n",
    });
    const p = await r.makePlan("--profile", "connected", "--agents", "codex");
    await r.cli(...args(p.guide.next));
    Object.assign(r.rt.env, { CODEX_SANDBOX: "seatbelt" });
    const o = (
      await r.cli("orient", "--task", "check the repository against its architecture rules")
    ).json;
    expect(o.skills).toEqual([
      expect.objectContaining({ id: "comforge-assurance", state: "current" }),
    ]);
  });
});
