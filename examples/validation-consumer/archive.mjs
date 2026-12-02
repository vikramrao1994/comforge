// A durable evidence archive, end to end, from the installed package: a file leaves the tree, a
// manifest records it, and verification against the retained base (refs/remotes/origin/main)
// accepts the main-line commit, rejects a feature-only commit and a tampered hash. Works in a
// throwaway Git repository; prints one line per case.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EVIDENCE_MANIFEST_SCHEMA,
  openRepository,
  serializeEvidenceManifest,
  verifyEvidenceManifests,
} from "@comforge/validation";

const root = mkdtempSync(join(tmpdir(), "archive-example-"));
const git = (...args) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};
const commit = (message) => {
  git("add", "-A");
  git("-c", "user.email=e@example.com", "-c", "user.name=E", "-c", "commit.gpgsign=false", "commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
};
try {
  git("init", "-q", "-b", "main");
  mkdirSync(join(root, "scripts"));
  const body = "export const run = 1;\n";
  writeFileSync(join(root, "scripts/run.ts"), body);
  const kept = commit("add");
  git("checkout", "-q", "-b", "feature");
  writeFileSync(join(root, "scripts/side.ts"), body);
  const side = commit("side");
  git("rm", "-q", "scripts/run.ts", "scripts/side.ts");
  commit("archive");
  git("update-ref", "refs/remotes/origin/main", kept);
  const sha256 = createHash("sha256").update(body).digest("hex");
  const entry = (path, at, hash = sha256) => ({ path, commit: at, sha256: hash, bytes: body.length, kind: "ts", retention: "archived" });
  const check = (label, entries) => {
    writeFileSync(join(root, "manifest.json"), serializeEvidenceManifest({ schema: EVIDENCE_MANIFEST_SCHEMA, batch: "example", entries }));
    const v = verifyEvidenceManifests(openRepository(root), ["manifest.json"], ["scripts/"], { anchor: { remote: "origin", branch: "main" } });
    const states = [...v.entries.values()].map((e) => e.state).join(",");
    console.log(`${label}: ${states} ${v.problems.map((p) => p.code).join(",") || "-"}`);
  };
  check("retained", [entry("scripts/run.ts", kept)]);
  check("feature-only", [entry("scripts/side.ts", side)]);
  check("tampered", [entry("scripts/run.ts", kept, "0".repeat(64))]);
} finally {
  rmSync(root, { recursive: true, force: true });
}
