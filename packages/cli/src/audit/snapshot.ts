import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fail } from "../errors.ts";
import { childEnv, git, gitRun, type RunOptions, type Runtime } from "../runtime.ts";
import { safePath } from "./contracts.ts";

/**
 * One commit's files in a private temporary directory, read from Git's objects. Nothing is checked
 * out: no worktree, index, filter, hook or attribute of the repository runs, and neither the
 * checkout nor its Git directory is written. Links and submodules are recorded, never created.
 */

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_FILES = 100_000;
const CHUNK_BYTES = 48 * 1024 * 1024;

export interface TreeEntry {
  mode: string;
  sha: string;
  size: number;
}

export interface Snapshot {
  /** The directory the files are in (its real path). */
  readonly dir: string;
  readonly commit: string;
  readonly tree: string;
  readonly entries: ReadonlyMap<string, TreeEntry>;
  /** Regular files, sorted. */
  readonly files: readonly string[];
  /** Files too large to copy (or past the total): a check that needs one is incomplete. */
  readonly skipped: readonly string[];
  /** Whether a path (a file or a directory) exists in the commit. */
  has(p: string): boolean;
  text(p: string): string | null;
  /** This runtime with every process started in the snapshot answered from the repository. */
  runtime: Runtime;
  /** The Git runner the validation engines read facts through. */
  gitRunner(args: readonly string[]): { status: number | null; stdout: string };
  /**
   * Removes what could run code in a tool (Cargo and toolchain settings) and what looks like a
   * credential file. Called before an analyzer that starts a tool, and before any agent.
   */
  restrict(): readonly string[];
  dispose(): void;
}

/** Settings a tool started in the directory would obey, and files that hold credentials. */
const WITHHELD = [
  // Without case: on a disk that ignores it, `RUST-TOOLCHAIN.toml` is the file the tool reads.
  /(?:^|\/)\.cargo\//i,
  /(?:^|\/)rust-toolchain(?:\.toml)?$/i,
  /(?:^|\/)\.env(?:\..*)?$/i,
  /(?:^|\/)\.(?:npmrc|netrc|pypirc|git-credentials)$/i,
  /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)$/i,
  /\.(?:pem|key|p12|pfx|keystore|jks)$/i,
];
const EXAMPLE = /(?:^|\/)\.env\.(?:example|sample|template|dist)$/i;
export const withheld = (p: string): boolean => !EXAMPLE.test(p) && WITHHELD.some((r) => r.test(p));

export function resolveCommit(
  rt: Runtime,
  root: string,
  ref: string,
): { commit: string; tree: string } {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._/@{}^~-]{0,254}$/.test(ref) || ref.includes(".."))
    fail("usage", "--ref names one commit, branch or tag", { ref });
  const r = gitRun(rt, root, [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${ref}^{commit}`,
  ]);
  const commit = r.stdout.trim();
  if (r.status !== 0 || !/^[0-9a-f]{40}$/.test(commit))
    fail("not-found", `${ref} names no commit in this repository`, { ref, reason: "ref-unknown" });
  return { commit, tree: git(rt, root, ["rev-parse", `${commit}^{tree}`]) };
}

export function readTree(rt: Runtime, root: string, commit: string): Map<string, TreeEntry> {
  const out = git(rt, root, ["ls-tree", "-r", "-l", "-z", "--full-tree", commit]);
  const entries = new Map<string, TreeEntry>();
  for (const record of out.split("\0")) {
    const tab = record.indexOf("\t");
    if (tab < 0) continue;
    const [mode = "", , sha = "", size = "-"] = record.slice(0, tab).trim().split(/\s+/);
    // Git answers "BAD" for an object this clone does not have.
    if (size !== "-" && !/^\d+$/.test(size))
      fail("git-failed", "this clone lacks some of the commit's files: fetch them, then audit", {
        reason: "objects-missing",
      });
    entries.set(record.slice(tab + 1), { mode, sha, size: size === "-" ? 0 : Number(size) });
  }
  if (entries.size > MAX_FILES)
    fail("policy-denied", `an audit reads at most ${MAX_FILES} files`, { files: entries.size });
  return entries;
}

export function openSnapshot(
  rt: Runtime,
  root: string,
  at: { commit: string; tree: string },
  options: { parent?: string } = {},
): Snapshot {
  const entries = readTree(rt, root, at.commit);
  const files: string[] = [];
  const skipped: string[] = [];
  const directories = new Set<string>();
  let total = 0;
  const wanted: { path: string; sha: string; size: number }[] = [];
  for (const [p, e] of [...entries].sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (let d = path.posix.dirname(p); d !== "."; d = path.posix.dirname(d)) directories.add(d);
    if (e.mode !== "100644" && e.mode !== "100755") continue;
    if (!safePath(p) || e.size > MAX_FILE_BYTES || total + e.size > MAX_TOTAL_BYTES) {
      skipped.push(p);
      continue;
    }
    total += e.size;
    files.push(p);
    wanted.push({ path: p, sha: e.sha, size: e.size });
  }
  const dir = realpathSync(mkdtempSync(path.join(options.parent ?? tmpdir(), "comforge-audit-")));
  const dispose = () => rmSync(dir, { recursive: true, force: true });
  try {
    for (let i = 0; i < wanted.length; ) {
      const chunk: typeof wanted = [];
      let bytes = 0;
      while (i < wanted.length && (chunk.length === 0 || bytes < CHUNK_BYTES)) {
        const w = wanted[i++] as (typeof wanted)[number];
        chunk.push(w);
        bytes += w.size;
      }
      const r = spawnSync("git", ["cat-file", "--batch"], {
        cwd: root,
        env: {
          ...childEnv(rt.env),
          GIT_TERMINAL_PROMPT: "0",
          GIT_NO_LAZY_FETCH: "1",
        } as NodeJS.ProcessEnv,
        input: chunk.map((c) => `${c.sha}\n`).join(""),
        maxBuffer: bytes + chunk.length * 128 + 4096,
      });
      if (r.error || r.status !== 0)
        fail("git-failed", "the commit's files could not be read from Git", { reason: "blobs" });
      const buf = r.stdout;
      let pos = 0;
      for (const c of chunk) {
        const nl = buf.indexOf(10, pos);
        const [sha, kind, size] = buf.subarray(pos, nl).toString("latin1").split(" ");
        if (nl < 0 || sha !== c.sha || kind !== "blob" || Number(size) !== c.size)
          fail("git-failed", "Git's answer for a file did not match its tree", { path: c.path });
        const target = path.join(dir, ...c.path.split("/"));
        mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        // Exclusive: on a case-insensitive disk two paths may be one file; the second is skipped.
        try {
          writeFileSync(target, buf.subarray(nl + 1, nl + 1 + c.size), { flag: "wx", mode: 0o600 });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          skipped.push(c.path);
        }
        pos = nl + 1 + c.size + 1;
      }
    }
  } catch (error) {
    dispose();
    throw error;
  }
  const missing = new Set(skipped);
  const inside = (cwd: string) => cwd === dir || cwd.startsWith(dir + path.sep);
  // The snapshot has no Git directory: a question asked there is answered by the repository,
  // about the pinned commit where it would have been about a working tree or an index.
  const answer = (args: readonly string[]): { status: number | null; stdout: string } | null => {
    if (args[0] === "ls-files")
      return { status: 0, stdout: `${[...entries.keys()].sort().join("\0")}\0` };
    if (args[0] === "diff") return { status: 0, stdout: "" };
    if (args[0] === "rev-parse" && args.includes("HEAD"))
      return { status: 0, stdout: `${at.commit}\n` };
    return null;
  };
  const gitRunner = (args: readonly string[]) => {
    const known = answer(args);
    if (known) return known;
    const r = gitRun(
      rt,
      root,
      args.map((a) => a.replace(/^HEAD(?=$|[:^~])/, at.commit)),
    );
    return { status: r.status, stdout: r.stdout };
  };
  const runtime: Runtime = {
    ...rt,
    cwd: dir,
    run(command: string, args: readonly string[], o: RunOptions) {
      if (!inside(o.cwd)) return rt.run(command, args, o);
      if (command !== "git")
        return { status: 127, stdout: "", stderr: "an audit runs no command", timedOut: false };
      const r = gitRunner(args);
      return { status: r.status, stdout: r.stdout, stderr: "", timedOut: false };
    },
  };
  let restricted: string[] | null = null;
  return {
    dir,
    ...at,
    entries,
    files: files.filter((f) => !missing.has(f)),
    skipped,
    has: (p) => p === "" || entries.has(p) || directories.has(p),
    text(p) {
      const e = entries.get(p);
      if (!e || missing.has(p)) return null;
      const file = path.join(dir, ...p.split("/"));
      try {
        if (!lstatSync(file).isFile()) return null;
        const bytes = readFileSync(file);
        return bytes.subarray(0, 8192).includes(0) ? null : bytes.toString("utf8");
      } catch {
        return null;
      }
    },
    runtime,
    gitRunner,
    restrict() {
      if (restricted) return restricted;
      restricted = [];
      for (const f of files)
        if (withheld(f) && existsSync(path.join(dir, f))) {
          rmSync(path.join(dir, f), { force: true });
          restricted.push(f);
        }
      return restricted;
    },
    dispose,
  };
}
