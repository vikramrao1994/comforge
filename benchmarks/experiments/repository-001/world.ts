/**
 * Cost: none — local Git only
 *
 * One run's repository: a fresh, disposable clone of a frozen commit of a real repository,
 * prepared so that every arm sees exactly the same files and history and nothing more.
 *
 * - Only the ancestry of the frozen commit is fetched: no later commit, branch, tag, reflog or
 *   unreachable object exists in the clone (`verifyBoundary` proves it).
 * - The repository's own agent instructions are replaced by one neutral file, and the paths
 *   the plan excludes are removed, in one preparation commit with a fixed identity and date.
 * - A review task names paths that hold the reviewed change's own verdict. They are removed
 *   from every commit between the base and the head, so `git show` cannot recover them, and
 *   the two revisions are tagged `review-base` and `review-head` (the rewrite changes SHAs).
 *
 * Nothing here reads or writes outside the source repository (read only) and the run's root.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GIT_TIMEOUT_MS, gitFailure } from "../../fixtures.ts";

export interface Preparation {
  /** The frozen commit (full SHA) whose ancestry the clone holds. */
  commit: string;
  /** Repository-relative paths and directories removed in the preparation commit. */
  exclude: readonly string[];
  /** The neutral instructions written to every name in `instructionFiles`. */
  instructions: string;
  instructionFiles: readonly string[];
  /** A review task: paths removed from every commit in base..commit, and the two tags. */
  review?: { base: string; hide: readonly string[] };
}

export interface PreparedRepository {
  dir: string;
  /** HEAD after preparation (the preparation commit). */
  head: string;
  /** The frozen commit's tree, and the prepared tree. */
  sourceTree: string;
  preparedTree: string;
  /** For a review task, the rewritten base and head (also tagged). */
  review: { base: string; head: string } | null;
  /** SHA-256 over every tracked path and blob id of the prepared tree. */
  inventoryDigest: string;
  trackedFiles: number;
}

const ENV = {
  GIT_AUTHOR_NAME: "benchmark",
  GIT_AUTHOR_EMAIL: "benchmark@invalid",
  GIT_COMMITTER_NAME: "benchmark",
  GIT_COMMITTER_EMAIL: "benchmark@invalid",
  GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
  GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  FILTER_BRANCH_SQUELCH_WARNING: "1",
};

export function git(cwd: string, args: string[], input?: string): string {
  const started = Date.now();
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    input,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: cwd, ...ENV },
    maxBuffer: 1 << 28,
    timeout: GIT_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  if (r.status !== 0) throw new Error(gitFailure(args, r, Date.now() - started));
  return r.stdout.trim();
}

const FULL_SHA = /^[0-9a-f]{40}$/;
const SAFE_PATH = (p: string) =>
  p.length > 0 && !p.startsWith("/") && !p.split("/").includes("..") && !p.includes("\0");

export function prepareRepository(source: string, dir: string, p: Preparation): PreparedRepository {
  if (!FULL_SHA.test(p.commit)) throw new Error("the frozen commit must be a full SHA");
  if (p.review && !FULL_SHA.test(p.review.base))
    throw new Error("the review base must be a full SHA");
  for (const x of [...p.exclude, ...p.instructionFiles, ...(p.review?.hide ?? [])])
    if (!SAFE_PATH(x)) throw new Error(`unsafe repository path: ${x}`);
  if (existsSync(dir)) throw new Error(`${dir} exists; a run always starts from a new directory`);
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  // Only the commit's ancestry: a fetch by SHA brings no other ref and no later object.
  git(dir, [
    "fetch",
    "-q",
    "--no-tags",
    "--no-write-fetch-head",
    path.resolve(source),
    `${p.commit}:refs/benchmark/frozen`,
  ]);
  git(dir, ["checkout", "-q", "-B", "main", "refs/benchmark/frozen"]);
  git(dir, ["update-ref", "-d", "refs/benchmark/frozen"]);
  const sourceTree = git(dir, ["rev-parse", "HEAD^{tree}"]);

  let review: PreparedRepository["review"] = null;
  if (p.review) {
    git(dir, ["merge-base", "--is-ancestor", p.review.base, "HEAD"]);
    const quoted = p.review.hide.map((h) => `'${h.replace(/'/g, "'\\''")}'`).join(" ");
    git(dir, [
      "filter-branch",
      "-f",
      "--index-filter",
      `git rm -r -q --cached --ignore-unmatch -- ${quoted}`,
      "--",
      `${p.review.base}..main`,
    ]);
    git(dir, ["tag", "review-base", p.review.base]);
    git(dir, ["tag", "review-head", "main"]);
    review = { base: p.review.base, head: git(dir, ["rev-parse", "main"]) };
  }

  for (const x of p.exclude) rmSync(path.join(dir, x), { recursive: true, force: true });
  for (const f of p.instructionFiles) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), p.instructions);
  }
  git(dir, ["add", "-A"]);
  git(dir, [
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "benchmark: neutral agent instructions and exclusions",
  ]);
  // The tools read the trusted configuration from origin's base branch; there is no origin.
  git(dir, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  // Nothing but the prepared history survives: no backup refs, no reflog, no loose leftovers.
  for (const ref of git(dir, ["for-each-ref", "--format=%(refname)", "refs/original"])
    .split("\n")
    .filter(Boolean))
    git(dir, ["update-ref", "-d", ref]);
  git(dir, ["reflog", "expire", "--expire=now", "--all"]);
  git(dir, ["gc", "-q", "--prune=now"]);
  const files = git(dir, ["ls-tree", "-r", "--full-tree", "HEAD"]).split("\n").filter(Boolean);
  return {
    dir,
    head: git(dir, ["rev-parse", "HEAD"]),
    sourceTree,
    preparedTree: git(dir, ["rev-parse", "HEAD^{tree}"]),
    review,
    inventoryDigest: createHash("sha256").update(files.join("\n")).digest("hex"),
    trackedFiles: files.length,
  };
}

export interface BoundaryReport {
  ok: boolean;
  problems: string[];
  refs: string[];
  commits: number;
}

/**
 * Proves the clone holds what the plan allows and nothing more. `forbidden` are text markers
 * that must occur nowhere in the reachable history (for example a hidden report's title), and
 * `forbiddenPaths` paths that must exist in no reachable commit.
 */
export function verifyBoundary(
  r: PreparedRepository,
  p: Preparation,
  o: { forbiddenPaths?: readonly string[]; forbiddenText?: readonly string[] } = {},
): BoundaryReport {
  const problems: string[] = [];
  const refs = git(r.dir, ["for-each-ref", "--format=%(refname)"]).split("\n").filter(Boolean);
  const allowed = new Set([
    "refs/heads/main",
    "refs/remotes/origin/main",
    ...(p.review ? ["refs/tags/review-base", "refs/tags/review-head"] : []),
  ]);
  for (const ref of refs) if (!allowed.has(ref)) problems.push(`unexpected ref ${ref}`);
  if (git(r.dir, ["rev-parse", "HEAD~1"]) !== (r.review?.head ?? p.commit))
    problems.push("the preparation commit's parent is not the frozen (or rewritten review) commit");
  // Every object in the store must be reachable from the allowed refs.
  const all = new Set(
    git(r.dir, ["cat-file", "--batch-all-objects", "--batch-check=%(objectname)"])
      .split("\n")
      .filter(Boolean),
  );
  const reachable = new Set(
    git(r.dir, ["rev-list", "--objects", "--all"])
      .split("\n")
      .map((l) => l.split(" ")[0])
      .filter(Boolean),
  );
  const stray = [...all].filter((o) => !reachable.has(o as string));
  if (stray.length) problems.push(`${stray.length} unreachable object(s) in the store`);
  if (existsSync(path.join(r.dir, ".git", "logs")) && git(r.dir, ["reflog", "--all"]) !== "")
    problems.push("a reflog survived");
  const head = git(r.dir, ["ls-tree", "-r", "--name-only", "--full-tree", "HEAD"]).split("\n");
  for (const x of p.exclude)
    if (head.some((f) => f === x || f.startsWith(`${x}/`)))
      problems.push(`excluded path present: ${x}`);
  for (const f of p.instructionFiles)
    if (readFileSync(path.join(r.dir, f), "utf8") !== p.instructions)
      problems.push(`${f} is not the neutral instructions`);
  for (const x of [...(p.review?.hide ?? []), ...(o.forbiddenPaths ?? [])]) {
    const hits = git(r.dir, ["log", "--all", "--format=%H", "--", x]);
    if (hits !== "") problems.push(`hidden path recoverable from history: ${x}`);
  }
  for (const t of o.forbiddenText ?? []) {
    const hit = spawnSync(
      "git",
      ["grep", "-l", "-F", "-e", t, ...git(r.dir, ["rev-list", "--all"]).split("\n")],
      {
        cwd: r.dir,
        encoding: "utf8",
        maxBuffer: 1 << 28,
      },
    );
    if (hit.status === 0) problems.push(`forbidden text found in history: ${t.slice(0, 40)}`);
  }
  const commits = Number(git(r.dir, ["rev-list", "--count", "--all"]));
  return { ok: problems.length === 0, problems, refs, commits };
}
