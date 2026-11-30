import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { claudeProjectDir, seatbeltProfile } from "../../benchmarks/experiments/e2e-001/client.ts";

// A session that cannot create its own project directory cannot write its transcript or compact
// its context, and ends with "Prompt is too long". The profile must allow exactly the name Claude
// Code uses: the resolved path with every character other than a letter or digit replaced by "-".

describe.skipIf(process.platform !== "darwin")("the session's project directory under the Seatbelt profile", () => {
  test("is named after the resolved path, and the profile lets the session create it", () => {
    const world = mkdtempSync(path.join(tmpdir(), "compaction-"));
    // Underscores and other punctuation, as in macOS per-user temp paths.
    const cwd = path.join(world, "re_po.x+1");
    mkdirSync(cwd);
    const resolved = realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, "-");
    expect(resolved).not.toContain("_");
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
      const unresolved = path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, "-");
      if (unresolved !== resolved) expect(mkdir(path.join(homedir(), ".claude", "projects", unresolved)).status).not.toBe(0);
      // Keeping punctuation other than "/" and "." (the earlier rule) names another directory.
      const punctuated = realpathSync(cwd).replace(/[/.]/g, "-");
      expect(mkdir(path.join(homedir(), ".claude", "projects", punctuated)).status).not.toBe(0);
      expect(mkdir(`${target}-other`).status).not.toBe(0);
    } finally {
      rmSync(target, { recursive: true, force: true });
      rmSync(world, { recursive: true, force: true });
    }
  });
});
