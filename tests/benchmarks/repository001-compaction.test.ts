import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { claudeProjectDir, seatbeltProfile } from "../../benchmarks/experiments/e2e-001/client.ts";

// The first comparative stage of repository-001 lost three runs: a session that needed to
// compact its context could not create its own project directory, because the profile allowed
// the directory named after the unresolved temporary path while Claude Code writes the resolved one.

describe.skipIf(process.platform !== "darwin")("the session's project directory under the Seatbelt profile", () => {
  test("is named after the resolved path, and the profile lets the session create it", () => {
    const world = mkdtempSync(path.join(tmpdir(), "compaction-"));
    const cwd = path.join(world, "repo");
    mkdirSync(cwd);
    const resolved = realpathSync(cwd).replace(/[/.]/g, "-");
    expect(claudeProjectDir(cwd)).toBe(resolved);
    const target = path.join(homedir(), ".claude", "projects", resolved);
    const profile = path.join(world, "p.sb");
    writeFileSync(profile, seatbeltProfile({ home: homedir(), worldRoot: world, cwd, egress: "loopback-only" }));
    const mkdir = (dir: string) => spawnSync("/usr/bin/sandbox-exec", ["-f", profile, "/bin/mkdir", "-p", dir], { encoding: "utf8" });
    try {
      const r = mkdir(target);
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      // The name built from the unresolved path, as before the fix, is a different directory
      // the profile does not allow: the defect this test pins.
      const unresolved = path.resolve(cwd).replace(/[/.]/g, "-");
      if (unresolved !== resolved) expect(mkdir(path.join(homedir(), ".claude", "projects", unresolved)).status).not.toBe(0);
      expect(mkdir(`${target}-other`).status).not.toBe(0);
    } finally {
      rmSync(target, { recursive: true, force: true });
      rmSync(world, { recursive: true, force: true });
    }
  });
});
