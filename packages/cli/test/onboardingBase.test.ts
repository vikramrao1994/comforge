/** New governed work needs one trusted base (issue #241, R1): what is refused, and what goes on as before. */
import { expect, test } from "bun:test";
import { baseConfig, createWorld } from "./harness.ts";

test("two bases: a start waits for the owner; work under way, and a clone that cannot know, go on", async () => {
  const w = createWorld();
  const git = (...args: string[]) => w.sh(w.primary, "git", ...args);
  try {
    const issues = Object.fromEntries(
      ["ACME-1", "ACME-2", "ACME-3"].map((id) => [id, String(w.specIssue(id))]),
    );
    const start = (id: string) => w.cli(["start", id, "--issue", issues[id] as string]);
    expect((await start("ACME-1")).code).toBe(0);
    const base = baseConfig();
    git("checkout", "--quiet", "-b", "release/1.x");
    w.commitFile(
      w.primary,
      "comforge.config.json",
      JSON.stringify({ ...base, repository: { ...base.repository, baseBranch: "release/1.x" } }),
      "a base of its own",
    );
    git("push", "--quiet", "origin", "release/1.x");
    // This clone was made before the remote had a branch, so it does not know the default one: as before.
    expect((await start("ACME-2")).code).toBe(0);
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    expect((await start("ACME-3")).json).toMatchObject({
      error: "untrusted-config-change",
      detail: {
        reason: "BASE_AMBIGUOUS",
        bases: { checkout: "origin/release/1.x", defaultBranch: "origin/main" },
      },
    });
    expect((await w.cli(["verify", "ACME-2"])).json.status).toBe("PASS");
    // A confirmation is of one base; no file of the repository can hold it.
    git("config", "--local", "--add", "comforge.confirmedBase", "origin/other");
    expect((await start("ACME-3")).code).toBe(1);
    git("config", "--local", "--add", "comforge.confirmedBase", "origin/release/1.x");
    expect((await start("ACME-3")).code).toBe(0);
  } finally {
    w.dispose();
  }
}, 60_000);
