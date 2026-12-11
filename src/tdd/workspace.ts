/**
 * Observed facts about a checkout for the TDD policy: which files changed since a commit, and
 * digests of the files the policy protects. Paths come from Git (tracked plus untracked files that
 * are not ignored) and are hashed from disk, so a symlink is recorded as its target, a deleted
 * tracked file as `deleted`, and a rename as one deletion and one addition.
 */
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";
import { fail } from "../errors.ts";
import { gitRun, type Runtime } from "../runtime.ts";
import {
  classifyPath,
  type FileDigests,
  isProtectedClass,
  matchesAny,
  type PathClass,
  sha256,
  type TddPolicy,
} from "./policy.ts";

const MAX_PROTECTED_FILES = 5000;

function gitZ(rt: Runtime, root: string, args: string[]): string[] {
  const r = gitRun(rt, root, args);
  if (r.status !== 0)
    fail("git-failed", `git ${args[0]} failed: ${r.stderr.trim().slice(0, 400)}`, { args });
  return r.stdout.split("\0").filter(Boolean);
}

/** `sha256:<hex>`, `symlink:<hex of the link target>`, `deleted`, or `other` (a directory, a submodule). */
export function digestFile(root: string, rel: string): string {
  const file = path.join(root, rel);
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(file);
  } catch {
    return "deleted";
  }
  if (stat.isSymbolicLink()) return `symlink:${sha256(readlinkSync(file))}`;
  if (!stat.isFile()) return "other";
  return `sha256:${sha256(readFileSync(file))}`;
}

/** Every file Git would see: tracked (even if deleted on disk) and untracked-but-not-ignored. */
export function listFiles(rt: Runtime, root: string): string[] {
  return [...new Set(gitZ(rt, root, ["ls-files", "-z", "-c", "-o", "--exclude-standard"]))].sort();
}

/** Files that differ from `commit` on disk: modified, staged, deleted, renamed or untracked. */
export function changedSince(rt: Runtime, root: string, commit: string): string[] {
  const diff = gitZ(rt, root, ["diff", "--name-only", "-z", "--no-renames", commit, "--"]);
  const untracked = gitZ(rt, root, ["ls-files", "-z", "-o", "--exclude-standard"]);
  return [...new Set([...diff, ...untracked])].sort();
}

/** Digests of the changed files of one class (for example production) since `commit`. */
export function changedOfClass(
  rt: Runtime,
  root: string,
  commit: string,
  policy: TddPolicy,
  classes: readonly PathClass[],
): FileDigests {
  const out: FileDigests = {};
  for (const rel of changedSince(rt, root, commit))
    if (classes.includes(classifyPath(rel, policy))) out[rel] = digestFile(root, rel);
  return out;
}

/** Digests of every test, support and runner configuration file. */
export function protectedFiles(rt: Runtime, root: string, policy: TddPolicy): FileDigests {
  const out: FileDigests = {};
  let n = 0;
  for (const rel of listFiles(rt, root)) {
    if (!isProtectedClass(classifyPath(rel, policy))) continue;
    if (++n > MAX_PROTECTED_FILES)
      fail("io", `more than ${MAX_PROTECTED_FILES} protected files; narrow workflow.tdd.testPaths`);
    out[rel] = digestFile(root, rel);
  }
  return out;
}

/**
 * The state of the whole checkout as one digest: the HEAD commit plus the digest of every file
 * that differs from it. Two equal digests mean the same files on disk (for Git-visible files).
 */
export function workspaceDigest(rt: Runtime, root: string): { head: string; digest: string } {
  const r = gitRun(rt, root, ["rev-parse", "HEAD"]);
  if (r.status !== 0) fail("git-failed", "git rev-parse HEAD failed");
  const head = r.stdout.trim();
  const changed = changedSince(rt, root, head).map((rel) => `${rel}\0${digestFile(root, rel)}`);
  return { head, digest: sha256(`${head}\n${changed.join("\n")}`) };
}

/** Files that differ from `commit`, each marked deleted when it is no longer on disk. */
export function changedWithState(
  rt: Runtime,
  root: string,
  commit: string,
): { path: string; deleted: boolean }[] {
  return changedSince(rt, root, commit).map((rel) => ({
    path: rel,
    deleted: digestFile(root, rel) === "deleted",
  }));
}

/** Trusted runner files (`workflow.tdd.runner.trustedFiles`) that differ from `base`. */
export function runnerFilesChanged(
  rt: Runtime,
  root: string,
  base: string,
  policy: TddPolicy,
): string[] {
  const trusted = policy.runner?.trustedFiles;
  if (!trusted || trusted.length === 0) return [];
  return changedSince(rt, root, base).filter((rel) => matchesAny(rel, trusted));
}

/**
 * What `verify` judges the TDD evidence against, on a clean checkout at the commit being verified:
 * the protected files now, and the production files that differ from the initiative's base.
 */
export function finalFacts(rt: Runtime, checkout: string, base: string, policy: TddPolicy) {
  return {
    protectedNow: protectedFiles(rt, checkout, policy),
    production: changedOfClass(rt, checkout, base, policy, ["production"]),
    runnerChanged: runnerFilesChanged(rt, checkout, base, policy),
  };
}
