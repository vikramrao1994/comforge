/**
 * Ownership acceptance for delegated work: what changed in a worktree since a baseline, and
 * whether every change is inside the delegation contract. Used by tooling/agents/contract.ts.
 *
 * The comparison reads the file system and `git status`, never the worker's report. It covers
 * added, modified, deleted and renamed files (both sides of a rename), untracked files, mode
 * changes, symbolic links and a moved HEAD. It never deletes, restores or stages anything: an
 * unauthorized change is reported for the primary to quarantine, never silently removed.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";
import { type Contract, isProtected, matchesAny } from "./policy.ts";

export const BASELINE_SCHEMA = "comforge-agent-ownership-baseline/v1";

export type FileState = string | null; // "file:<mode>:<sha256>" | "link:<target>" | "dir" | null (absent)

export type Baseline = {
  schema: typeof BASELINE_SCHEMA;
  task: string;
  worktree: string;
  head: string;
  takenAt: string;
  /** Paths git reported as changed at the baseline, with their state then. */
  dirty: Record<string, FileState>;
};

export type Verdict = {
  ok: boolean;
  task: string;
  headMoved: boolean;
  /** Paths the worker changed (state differs from the baseline). */
  changed: string[];
  /** Changed paths outside the contract, with the reason. */
  escapes: { path: string; reason: string }[];
};

function git(cwd: string, args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Every path `git status` reports, both sides of a rename included. */
export function dirtyPaths(worktree: string): string[] {
  const out = git(worktree, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--ignored=no",
  ]);
  const items = out.split("\0").filter(Boolean);
  const paths: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const entry = items[i] as string;
    const status = entry.slice(0, 2);
    paths.push(entry.slice(3));
    if (status.includes("R") || status.includes("C")) {
      i++;
      if (items[i]) paths.push(items[i] as string);
    }
  }
  return [...new Set(paths)].sort();
}

export function fileState(worktree: string, rel: string): FileState {
  const abs = path.join(worktree, rel);
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) return `link:${readlinkSync(abs)}`;
    if (st.isDirectory()) return "dir";
    const digest = createHash("sha256").update(readFileSync(abs)).digest("hex");
    return `file:${(st.mode & 0o777).toString(8)}:${digest}`;
  } catch {
    return null;
  }
}

export function takeBaseline(task: string, worktree: string, now = new Date()): Baseline {
  const dirty: Record<string, FileState> = {};
  for (const p of dirtyPaths(worktree)) dirty[p] = fileState(worktree, p);
  return {
    schema: BASELINE_SCHEMA,
    task,
    worktree,
    head: git(worktree, ["rev-parse", "HEAD"]).trim(),
    takenAt: now.toISOString(),
    dirty,
  };
}

/** Pure: which of the changed paths the contract does not cover. */
export function judge(
  changed: string[],
  contract: Pick<Contract, "allowedWrites">,
  states: Record<string, FileState>,
): Verdict["escapes"] {
  const escapes: Verdict["escapes"] = [];
  for (const p of changed) {
    if (p.split("/").includes("..") || p.startsWith("/"))
      escapes.push({ path: p, reason: "path leaves the worktree" });
    else if (isProtected(p)) escapes.push({ path: p, reason: "protected path" });
    else if (!matchesAny(p, contract.allowedWrites))
      escapes.push({ path: p, reason: "not in the contract's allowed writes" });
    else if (states[p]?.startsWith("link:")) escapes.push({ path: p, reason: "symbolic link" });
  }
  return escapes;
}

export function verifyOwnership(
  baseline: Baseline,
  contract: Pick<Contract, "allowedWrites">,
): Verdict {
  const head = git(baseline.worktree, ["rev-parse", "HEAD"]).trim();
  const now = dirtyPaths(baseline.worktree);
  const candidates = [...new Set([...now, ...Object.keys(baseline.dirty)])].sort();
  const states: Record<string, FileState> = {};
  const changed: string[] = [];
  for (const p of candidates) {
    const state = fileState(baseline.worktree, p);
    states[p] = state;
    const before = p in baseline.dirty ? baseline.dirty[p] : "clean";
    // A path clean at the baseline is unchanged only if it is still clean now.
    if (before === "clean" ? now.includes(p) : before !== state) changed.push(p);
  }
  const escapes = judge(changed, contract, states);
  if (head !== baseline.head)
    escapes.unshift({
      path: "HEAD",
      reason: `HEAD moved from ${baseline.head.slice(0, 12)} to ${head.slice(0, 12)}: workers never commit`,
    });
  return {
    ok: escapes.length === 0,
    task: baseline.task,
    headMoved: head !== baseline.head,
    changed,
    escapes,
  };
}
