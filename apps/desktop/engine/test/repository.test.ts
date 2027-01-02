import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { call } from "../host.ts";
import { ROUTES, type Route } from "../routes.ts";

/** A committed repository with no Comforge configuration and no JavaScript in it. */
function goRepository(options: { remote?: boolean } = {}): { checkout: string; env: Record<string, string> } {
  const checkout = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-desktop-repo-")));
  writeFileSync(path.join(checkout, "go.mod"), "module example.com/api\n\ngo 1.22\n");
  writeFileSync(path.join(checkout, "main.go"), "package main\n\nfunc main() {}\n");
  const env = { HOME: checkout, PATH: process.env.PATH ?? "", GIT_CONFIG_GLOBAL: "/dev/null" };
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd: checkout, env });
    if (r.status !== 0) throw new Error(String(r.stderr));
  };
  git("init", "-q", "-b", "main", ".");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  // Never contacted: every call in these tests is offline.
  if (options.remote) git("remote", "add", "origin", "https://github.com/example/api.git");
  return { checkout, env };
}

const result = async (method: string, params: Record<string, unknown>, env: Record<string, string>) => {
  const r = await call("t", method, params, { env });
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.result as Record<string, never>;
};

describe("a repository's own Comforge setup", () => {
  test("doctor names the onboarding state and every capability, offline and read-only", async () => {
    const { checkout, env } = goRepository();
    const before = readdirSync(checkout).sort();
    const doctor = (await result("repositoryDoctor", { checkout, offline: true }, env)) as unknown as {
      onboarding: {
        state: string;
        next: string[];
        repository: { languages: string[]; branchStatus: string; ambiguity: string[] };
        capabilities: { id: string; status: string; reasonCode: string; remediation: string }[];
      };
    };
    expect(doctor.onboarding.state).toBe("uninitialized");
    expect(doctor.onboarding.repository.languages).toEqual(["go"]);
    // No remote: the base branch is inferred, and the engine says so instead of guessing.
    expect(doctor.onboarding.repository.branchStatus).toBe("inferred");
    expect(doctor.onboarding.repository.ambiguity.length).toBeGreaterThan(0);
    const statuses = new Set(doctor.onboarding.capabilities.map((c) => c.status));
    for (const s of statuses) expect(["active", "available", "recommended", "blocked", "unsupported", "unknown"]).toContain(s);
    expect(doctor.onboarding.capabilities.find((c) => c.id === "governed-delivery")?.status).toBe("blocked");
    expect(readdirSync(checkout).sort()).toEqual(before);
  });

  test("a preview writes nothing and does not turn a Go repository into a JavaScript one", async () => {
    const { checkout, env } = goRepository();
    const before = readdirSync(checkout).sort();
    const preview = (await result("setupPreview", { checkout, policies: true, tdd: "off", offline: true }, env)) as unknown as {
      written: boolean;
      file: string;
      content: { validation: { commands: { name: string }[] }; workflow: { tdd: { mode: string } } };
      policies: { kind: string; path: string; written: boolean }[];
    };
    expect(preview.written).toBe(false);
    expect(preview.file).toBe("comforge.config.json");
    expect(preview.content.validation.commands.map((c) => c.name)).toContain("test");
    expect(preview.content.workflow.tdd.mode).toBe("off");
    expect(preview.policies.every((p) => p.written === false)).toBe(true);
    expect(readdirSync(checkout).sort()).toEqual(before);
    expect(existsSync(path.join(checkout, "package.json"))).toBe(false);
  });

  test("apply writes the previewed files, keeps them on a second run, and is not yet a trusted baseline", async () => {
    const { checkout, env } = goRepository({ remote: true });
    const preview = (await result("setupPreview", { checkout, policies: true, offline: true }, env)) as unknown as { content: unknown };
    const applied = (await result("setupApply", { checkout, policies: true, offline: true }, env)) as unknown as { written: boolean };
    expect(applied.written).toBe(true);
    const file = path.join(checkout, "comforge.config.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(preview.content as never);
    // The owner edits a value; a rerun keeps it (no --force exists on this route).
    const edited = JSON.parse(readFileSync(file, "utf8"));
    edited.evidence.reportDir = "my-reports";
    writeFileSync(file, `${JSON.stringify(edited, null, 2)}\n`);
    const hygiene = readFileSync(path.join(checkout, "comforge.hygiene.json"), "utf8");
    await result("setupApply", { checkout, policies: true, offline: true }, env);
    expect(JSON.parse(readFileSync(file, "utf8")).evidence.reportDir).toBe("my-reports");
    expect(readFileSync(path.join(checkout, "comforge.hygiene.json"), "utf8")).toBe(hygiene);
    // Written locally is a plan, never readiness: the remote base is the trusted configuration.
    const doctor = (await result("repositoryDoctor", { checkout, offline: true }, env)) as unknown as { onboarding: { state: string } };
    expect(doctor.onboarding.state).toBe("local-plan");
    expect(existsSync(path.join(checkout, "package.json"))).toBe(false);
  });

  test("without a GitHub remote nothing is written on a guess, and the engine names the next step", async () => {
    const { checkout, env } = goRepository();
    const before = readdirSync(checkout).sort();
    const applied = (await result("setupApply", { checkout, policies: true, offline: true }, env)) as unknown as {
      written?: boolean;
      next: string[];
    };
    expect(applied.written ?? false).toBe(false);
    expect(applied.next.join(" ")).toContain("repository.owner");
    expect(readdirSync(checkout).sort()).toEqual(before);
  });

  test("the checkout is a checked path, and a folder that is not a repository is the CLI's refusal", async () => {
    const { checkout, env } = goRepository();
    for (const bad of ["relative/path", `${checkout}/../etc`, "", "~/repo"]) {
      const r = await call("t", "repositoryDoctor", { checkout: bad }, { env });
      expect(!r.ok && r.error.code).toBe("params-invalid");
    }
    const gone = await call("t", "repositoryDoctor", { checkout: `${checkout}-absent` }, { env });
    expect(!gone.ok && gone.error.code).toBe("not-found");
    const plain = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-desktop-plain-")));
    const notRepo = await call("t", "setupPreview", { checkout: plain }, { env });
    expect(notRepo.ok).toBe(false);
    expect(readdirSync(plain)).toEqual([]);
  });

  test("an option cannot be smuggled in as a value", async () => {
    const { checkout, env } = goRepository();
    const spec = { checkout, ticket: "DEMO-1", title: "A title", body: "Body" };
    for (const [method, params] of [
      ["knowledgeSearch", { checkout, query: "--rebuild" }],
      ["knowledgeSearch", { checkout, query: "x", docTypes: ["report;rm"] }],
      ["knowledgeGet", { checkout, path: "../outside.md" }],
      ["knowledgeGet", { checkout, path: "/etc/passwd" }],
      ["knowledgeGet", { checkout, path: "--full" }],
      ["knowledgeGet", { checkout, path: "docs/a.md", section: "--full" }],
      ["setupPreview", { checkout, baseBranch: "--force" }],
      ["setupPreview", { checkout, force: true }],
      ["setupApply", { checkout, force: true }],
      ["agentPreview", { checkout, client: "sh" }],
      ["specPublishPlan", { ...spec, title: "--execute" }],
      ["specPublishPlan", { ...spec, title: "two\nlines" }],
      ["specPublishPlan", { ...spec, ticket: "--issue" }],
      ["specPublishPlan", { ...spec, ticket: "DEMO-1 --execute" }],
      ["specPublishPlan", { ...spec, body: "x".repeat(60_001) }],
      ["specPublishPlan", { ...spec, execute: true }],
      ["specPublishPlan", { ...spec, bodyFile: "/etc/passwd" }],
      ["artifactsPlan", { checkout, issue: 7, files: ["relative.md"], purpose: "input" }],
      ["artifactsPlan", { checkout, issue: 7, files: [`${checkout}/../x`], purpose: "input" }],
      ["artifactsPlan", { checkout, issue: 7, files: Array.from({ length: 11 }, (_, i) => `/f/${i}`), purpose: "input" }],
      ["artifactsPlan", { checkout, issue: 7, files: ["/f/a"], purpose: "anything" }],
      ["artifactsPlan", { checkout, issue: 7, files: ["/f/a"], purpose: "input", note: "--execute" }],
      ["artifactsPlan", { checkout, issue: 0, files: ["/f/a"], purpose: "input" }],
      ["reviewList", { checkout, pr: -1 }],
    ] as const) {
      const r = await call("t", method, params, { env });
      expect(!r.ok && r.error.code).toBe("params-invalid");
    }
  });
});

describe("specifications, artifacts, knowledge and reviews", () => {
  const spec = { checkout: "/r", ticket: "DEMO-42", title: "Add retries", body: "## Goal\n--execute is text here" };

  test("a specification's body reaches the CLI as a private file, never as an argument", () => {
    const plan = ROUTES.specPublishPlan.argv(ROUTES.specPublishPlan.params.parse(spec) as never);
    expect(plan.args).toEqual(["spec", "publish", "DEMO-42", "--title", "Add retries"]);
    expect(plan.files).toEqual([{ flag: "--body-file", name: "specification.md", text: spec.body }]);
    expect(plan.args.join(" ")).not.toContain("--execute");
    const write = ROUTES.specPublish.argv(ROUTES.specPublish.params.parse({ ...spec, issue: 12 }) as never);
    expect(write.args).toEqual(["spec", "publish", "DEMO-42", "--title", "Add retries", "--issue", "12", "--execute"]);
    expect(write.grant).toBeUndefined();
    expect(ROUTES.specPublishPlan.kind).toBe("read");
    expect(ROUTES.specPublish.kind).toBe("control");
  });

  test("an owner's signed grant for a publication is passed as a file, only to the write", () => {
    const envelope = { schema: "x", payload: "y" };
    const write = ROUTES.specPublish.argv(ROUTES.specPublish.params.parse({ ...spec, envelope }) as never);
    expect(write.grant).toEqual(envelope);
    expect(ROUTES.specPublishPlan.params.safeParse({ ...spec, envelope }).success).toBe(false);
  });

  test("artifacts are planned before they are stored, and only picked absolute files are named", () => {
    const p = { checkout: "/r", issue: 7, files: ["/picked/a.png", "/picked/b.md"], purpose: "input", note: "Mockups" };
    const plan = ROUTES.artifactsPlan.argv(ROUTES.artifactsPlan.params.parse(p) as never).args;
    expect(plan).toEqual(["artifacts", "attach", "--issue", "7", "--purpose", "input", "--note", "Mockups", "/picked/a.png", "/picked/b.md"]);
    const write = ROUTES.artifactsAttach.argv(ROUTES.artifactsAttach.params.parse(p) as never).args;
    expect(write).toEqual([...plan.slice(0, 8), "--execute", "/picked/a.png", "/picked/b.md"]);
    expect(ROUTES.artifactsList.argv({ checkout: "/r", issue: 7 } as never).args).toEqual(["artifacts", "list", "--issue", "7"]);
  });

  test("issue #208: the viewer lists a pull request's files; one verified artifact goes to a file the native side names", () => {
    expect(ROUTES.artifactsListPull.argv({ checkout: "/r", pr: 9 } as never).args).toEqual(["artifacts", "list", "--pr", "9"]);
    const good = { checkout: "/r", target: "pull", number: 9, id: "art_0123456789abcdef01234567", output: "/private/dir/file" };
    expect(ROUTES.artifactsFetch.argv(ROUTES.artifactsFetch.params.parse(good) as never).args).toEqual([
      "artifacts",
      "get",
      "--pr",
      "9",
      "art_0123456789abcdef01234567",
      "--output",
      "/private/dir/file",
    ]);
    for (const id of ["../x", "art_0123", "--output", "art_0123456789ABCDEF01234567"])
      expect(ROUTES.artifactsFetch.params.safeParse({ ...good, id }).success).toBe(false);
    for (const output of ["relative", "/a/../b", "--output", "/a\0b"]) expect(ROUTES.artifactsFetch.params.safeParse({ ...good, output }).success).toBe(false);
    expect(ROUTES.artifactsFetch.params.safeParse({ ...good, target: "commit" }).success).toBe(false);
  });

  test("an owner's grant for one attachment batch is passed as a file, only to the write", () => {
    const p = { checkout: "/r", issue: 7, files: ["/picked/a.png"], purpose: "input" };
    const envelope = { grant: { scope: "x" }, keyId: "0123456789abcdef", signature: "s" };
    const write = ROUTES.artifactsAttach.argv(ROUTES.artifactsAttach.params.parse({ ...p, envelope }) as never);
    expect(write.grant).toEqual(envelope);
    expect(write.args).not.toContain("--grant");
    expect(ROUTES.artifactsPlan.params.safeParse({ ...p, envelope }).success).toBe(false);
  });

  test("knowledge reads are bounded and read-only: an outline, or one named section", () => {
    expect(ROUTES.knowledgeGet.argv({ checkout: "/r", path: "docs/a.md" } as never).args).toEqual(["knowledge", "get", "--path", "docs/a.md", "--outline"]);
    expect(ROUTES.knowledgeGet.argv({ checkout: "/r", path: "docs/a.md", section: "Decision" } as never).args).toEqual([
      "knowledge",
      "get",
      "--path",
      "docs/a.md",
      "--section",
      "Decision",
    ]);
    const search = ROUTES.knowledgeSearch.argv(
      ROUTES.knowledgeSearch.params.parse({ checkout: "/r", query: "release", docTypes: ["decision", "report"], sections: 2 }) as never,
    ).args;
    expect(search).toEqual(["knowledge", "search", "--query", "release", "--limit", "8", "--doc-type", "decision,report", "--sections-per-document", "2"]);
    expect(ROUTES.reviewList.argv({ checkout: "/r", pr: 9 } as never).args).toEqual(["review", "list", "9"]);
  });

  test("the publication dry run is the published CLI's: a repository without a configuration is refused, and nothing is left behind", async () => {
    const { checkout, env } = goRepository();
    const before = readdirSync(checkout).sort();
    const scratchBefore = readdirSync(tmpdir()).filter((n) => n.startsWith("comforge-desktop-") && !n.includes("repo") && !n.includes("plain"));
    const r = await call("t", "specPublishPlan", { checkout, ticket: "DEMO-1", title: "T", body: "B" }, { env });
    expect(r.ok).toBe(false);
    expect(readdirSync(checkout).sort()).toEqual(before);
    const scratchAfter = readdirSync(tmpdir()).filter((n) => n.startsWith("comforge-desktop-") && !n.includes("repo") && !n.includes("plain"));
    expect(scratchAfter.filter((n) => !scratchBefore.includes(n))).toEqual([]);
  });

  test("the artifact exchange is bundled: a plan is refused by the CLI's own checks, not for a missing package", async () => {
    const { checkout, env } = goRepository({ remote: true });
    const file = path.join(checkout, "main.go");
    const r = await call("t", "artifactsPlan", { checkout, issue: 7, files: [file], purpose: "input" }, { env });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.detail.reason).not.toBe("artifacts-not-installed");
  });
});

describe("issue #198 (second revision): a follow-up budget and its stop", () => {
  const job = `job-${"a".repeat(32)}`;
  test("authorizeLocal passes a budget as the CLI's flags, and only a valid one", () => {
    const parse = (p: unknown) => ROUTES.authorizeLocal.params.safeParse(p);
    const ok = parse({ jobId: job, expectDigest: "d".repeat(64), followUp: { ci: true, reviews: true, rounds: 2, hours: 24, reviewers: ["alice"] } });
    expect(ok.success).toBe(true);
    const { args } = ROUTES.authorizeLocal.argv(ok.data as never);
    expect(args.slice(args.indexOf("--follow-up"))).toEqual([
      "--follow-up",
      "ci,reviews",
      "--follow-up-rounds",
      "2",
      "--follow-up-hours",
      "24",
      "--follow-up-reviewers",
      "alice",
    ]);
    expect(parse({ jobId: job, expectDigest: "d".repeat(64), followUp: { ci: false, reviews: false, rounds: 1, hours: 1 } }).success).toBe(false);
    expect(parse({ jobId: job, expectDigest: "d".repeat(64), followUp: { ci: true, reviews: false, rounds: 9, hours: 1 } }).success).toBe(false);
    expect(parse({ jobId: job, expectDigest: "d".repeat(64), followUp: { ci: true, reviews: false, rounds: 1, hours: 1, merge: true } }).success).toBe(false);
  });

  test("followUp stops or resumes, nothing else", () => {
    expect(ROUTES.followUp.kind).toBe("control");
    expect(ROUTES.followUp.argv(ROUTES.followUp.params.parse({ jobId: job, action: "stop" }) as never).args).toEqual(["follow-up", job, "--stop"]);
    expect(ROUTES.followUp.params.safeParse({ jobId: job, action: "merge" }).success).toBe(false);
  });
});

describe("one reviewed setup plan (issue #241)", () => {
  const checkout = "/work/api";
  const argv = (method: string, params: Record<string, unknown>) => {
    const route = (ROUTES as Record<string, Route>)[method];
    if (!route) throw new Error(`no route ${method}`);
    return route.argv(route.params.parse(params) as never);
  };
  test("the plan is asked for offline with known choices only; the inspection takes none", () => {
    expect(argv("onboardingInspect", { checkout }).args).toEqual(["onboarding", "inspect"]);
    expect(argv("onboardingPlan", { checkout, profile: "connected", agents: ["claude-code", "codex"], baseBranch: "trunk" }).args).toEqual([
      "onboarding",
      "plan",
      "--profile",
      "connected",
      "--agents",
      "claude-code,codex",
      "--base-branch",
      "trunk",
      "--offline",
    ]);
    for (const bad of [
      { profile: "everything" },
      { profile: "custom" },
      { profile: "assurance", capabilities: ["security"] },
      { profile: "connected", agents: ["cursor"] },
      { profile: "assurance", baseBranch: "--execute" },
      { profile: "assurance", execute: true },
    ])
      expect(ROUTES.onboardingPlan?.params.safeParse({ checkout, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
  test("applying hands the reviewed plan over as a file, and is a write", () => {
    const plan = { schema: "comforge-onboarding-plan/v1", planDigest: "d" };
    const made = argv("onboardingApply", { checkout, plan });
    expect(made.args).toEqual(["onboarding", "apply", "--execute"]);
    expect(made.files).toEqual([{ flag: "--plan", name: "plan.json", text: JSON.stringify(plan) }]);
    expect([ROUTES.onboardingApply?.kind, ROUTES.onboardingPlan?.kind, ROUTES.onboardingInspect?.kind]).toEqual(["control", "read", "read"]);
    expect(ROUTES.onboardingApply?.params.safeParse({ checkout, plan, path: "/etc/x" }).success).toBe(false);
  });
});
