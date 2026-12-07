/**
 * What an evaluation result is evidence for, as content digests of committed trees rather than a
 * commit hash. A later commit that only adds evaluation output (results, the generated report)
 * changes neither digest, so a result measured at commit X is provably about the inputs of every
 * later commit with the same digests. That avoids self-referential hashes: the commit that adds
 * the evidence cannot name itself, but it can show that its inputs equal the measured ones.
 *
 *   hostInputs   — every committed file under apps/knowledge-mcp (code, lockfile, configuration,
 *                  tests, frozen queries), except evaluation output;
 *   corpusInputs — every committed file the snapshot can read: docs/ and comforge.knowledge.json.
 *
 * Each is the SHA-256 of `git ls-tree -r <commit>` lines (mode, type, blob id, path), sorted.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

export const HOST_PREFIX = "apps/knowledge-mcp/";
/** Evaluation output: never an input of the thing it measures. */
export const OUTPUT_PATHS = [
  "apps/knowledge-mcp/evaluation/results/",
  "apps/knowledge-mcp/evaluation/REPORT.md",
];
export const CORPUS_PATHS = ["docs", "comforge.knowledge.json"];

function tree(repo: string, commit: string, paths: string[]): string[] {
  const r = spawnSync("git", ["-C", repo, "ls-tree", "-r", "--full-tree", commit, "--", ...paths], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`git ls-tree ${commit}: ${r.stderr}`);
  return r.stdout.split("\n").filter(Boolean).sort();
}

const digest = (lines: string[]) =>
  createHash("sha256")
    .update(`${lines.join("\n")}\n`)
    .digest("hex");

export function inputDigests(repo: string, commit: string) {
  const host = tree(repo, commit, [HOST_PREFIX]).filter(
    (line) => !OUTPUT_PATHS.some((p) => line.split("\t")[1]?.startsWith(p)),
  );
  return {
    hostInputs: digest(host),
    hostFiles: host.length,
    corpusInputs: digest(tree(repo, commit, CORPUS_PATHS)),
  };
}
