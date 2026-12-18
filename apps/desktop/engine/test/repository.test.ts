import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { call } from "../host.ts";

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
    for (const [method, params] of [
      ["knowledgeSearch", { checkout, query: "--rebuild" }],
      ["setupPreview", { checkout, baseBranch: "--force" }],
      ["setupPreview", { checkout, force: true }],
      ["setupApply", { checkout, force: true }],
      ["agentPreview", { checkout, client: "sh" }],
    ] as const) {
      const r = await call("t", method, params, { env });
      expect(!r.ok && r.error.code).toBe("params-invalid");
    }
  });
});
