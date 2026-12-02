/**
 * Repository facts: the working tree and Git state, read once and shared by every rule.
 *
 * Trust boundary: every path a rule asks about is checked to be a contained project-relative
 * path, reads resolve symlinks and refuse anything outside the root, and the walk never follows
 * a symlink. Git runs through an injected argv runner (no shell), so tests and hosts control it.
 * Nothing here writes: the engines never delete, move, rewrite or fix a file.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { type Dirent, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { compareStrings, isSafeRelativePath } from "./paths.ts";

export interface GitResult {
  readonly status: number | null;
  readonly stdout: string;
}
export type GitRunner = (args: readonly string[]) => GitResult;

export interface StagedChange {
  readonly path: string;
  readonly status: "A" | "M" | "D" | "R" | "C";
  readonly renamedFrom?: string;
}

export interface WalkOptions {
  /** Directory names never entered, anywhere. */
  readonly ignoreDirectories: readonly string[];
  /** Directory names skipped as archived. */
  readonly archiveDirectories: readonly string[];
}

/** Largest file a rule reads as text; larger files are treated as unreadable. */
export const MAX_TEXT_BYTES = 16 * 1024 * 1024;

export interface Repository {
  readonly root: string;
  /** `root` with symlinks resolved; external tools (Cargo) report canonical paths. */
  readonly realRoot: string;
  /** Files (not directories, not symlinks) under each project-relative prefix, sorted. */
  walk(prefixes: readonly string[], options: WalkOptions): string[];
  exists(relPath: string): boolean;
  isDirectory(relPath: string): boolean;
  /** Immediate entries of a directory (names), or [] when it is not one. */
  list(relPath: string): { name: string; directory: boolean; file: boolean }[];
  readText(relPath: string): string | undefined;
  readBytes(relPath: string): Uint8Array | undefined;
  size(relPath: string): number | undefined;
  sha256(relPath: string): string | undefined;
  /** `git ls-files`; empty when Git is unavailable (see `gitAvailable`). */
  tracked(): readonly string[];
  /** `git diff --cached`; empty when Git is unavailable. */
  staged(): readonly StagedChange[];
  /** Every path some commit deleted (read lazily, once). */
  deleted(): readonly string[];
  gitAvailable(): boolean;
  /** `true` for a shallow clone; undefined when Git cannot say. */
  isShallow(): boolean | undefined;
  /** The commit a ref names (`git rev-parse --verify <ref>^{commit}`); undefined when it has none. */
  resolveCommit(ref: string): string | undefined;
  /** Every commit reachable from `commit` (`git rev-list`); undefined when Git fails. */
  ancestorsOf(commit: string): ReadonlySet<string> | undefined;
  /**
   * Object metadata at each `<commit>:<path>` from one `git cat-file --batch-check`, read before
   * any content so sizes can be bounded first. `null` where Git has no such object.
   */
  objectInfo(specs: readonly BlobSpec[]): (ObjectInfo | null)[] | undefined;
  /**
   * Length and SHA-256 of each `<commit>:<path>` blob from one `git cat-file --batch` whose output
   * may not exceed `maxOutputBytes`; contents are hashed and dropped, never returned. `null` where
   * there is no blob; undefined when the read failed, overran the budget or was malformed.
   */
  blobDigests(
    specs: readonly BlobSpec[],
    maxOutputBytes: number,
  ): (BlobDigest | null)[] | undefined;
}

export interface BlobSpec {
  readonly commit: string;
  readonly path: string;
}
export interface ObjectInfo {
  readonly type: string;
  readonly size: number;
}
export interface BlobDigest {
  readonly size: number;
  readonly sha256: string;
}
/**
 * Git object access that needs binary-safe stdin/stdout; injectable so tests and hosts can
 * control it. Callers validate both spec fields first: the batch protocol is line based.
 */
export interface ObjectReader {
  info(specs: readonly BlobSpec[]): (ObjectInfo | null)[] | undefined;
  digests(specs: readonly BlobSpec[], maxOutputBytes: number): (BlobDigest | null)[] | undefined;
}

const specLines = (specs: readonly BlobSpec[]) =>
  specs.map((s) => `${s.commit}:${s.path}\n`).join("");

export function defaultObjectReader(root: string): ObjectReader {
  return {
    info(specs) {
      if (specs.length === 0) return [];
      const r = spawnSync("git", ["cat-file", "--batch-check=%(objecttype) %(objectsize)"], {
        cwd: root,
        input: specLines(specs),
        encoding: "utf8",
        // One short line per spec: a fixed bound, never content.
        maxBuffer: 64 * 1024 + specs.length * 4200,
      });
      if (r.error || r.status !== 0) return undefined;
      return parseBatchCheck(r.stdout, specs.length);
    },
    digests(specs, maxOutputBytes) {
      if (specs.length === 0) return [];
      // spawnSync kills git and reports an error once output passes maxBuffer, so a budget is
      // enforced against what Git actually writes, whatever the metadata or manifest said.
      const r = spawnSync("git", ["cat-file", "--batch"], {
        cwd: root,
        input: specLines(specs),
        maxBuffer: maxOutputBytes,
      });
      if (r.error || r.status !== 0 || !r.stdout) return undefined;
      return digestCatFileBatch(r.stdout, specs.length);
    },
  };
}

/** Parses `--batch-check=%(objecttype) %(objectsize)` output; `<spec> missing` lines are `null`. */
export function parseBatchCheck(out: string, count: number): (ObjectInfo | null)[] | undefined {
  const lines = out.split("\n");
  if (lines.length < count) return undefined;
  const result: (ObjectInfo | null)[] = [];
  for (let i = 0; i < count; i++) {
    const line = lines[i] as string;
    if (/ (missing|ambiguous)$/.test(line)) {
      result.push(null);
      continue;
    }
    const m = /^(\w+) (\d+)$/.exec(line);
    if (!m) return undefined;
    result.push({ type: m[1] as string, size: Number(m[2]) });
  }
  return result;
}

/**
 * Hashes `git cat-file --batch` output (`<oid> <type> <size>\n<bytes>\n` or `<spec> missing\n`)
 * without copying contents. Truncated or malformed output is undefined, never a partial answer.
 */
export function digestCatFileBatch(
  out: Uint8Array,
  count: number,
): (BlobDigest | null)[] | undefined {
  const result: (BlobDigest | null)[] = [];
  let at = 0;
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    const nl = out.indexOf(10, at);
    if (nl === -1) return undefined;
    const header = decoder.decode(out.subarray(at, nl));
    if (/ (missing|ambiguous)$/.test(header)) {
      result.push(null);
      at = nl + 1;
      continue;
    }
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header);
    if (!m) return undefined;
    const size = Number(m[2]);
    if (nl + 1 + size + 1 > out.length || out[nl + 1 + size] !== 10) return undefined;
    // A tree or commit at that spec is not a file: absent, never content.
    result.push(
      m[1] === "blob"
        ? {
            size,
            sha256: createHash("sha256")
              .update(out.subarray(nl + 1, nl + 1 + size))
              .digest("hex"),
          }
        : null,
    );
    at = nl + 1 + size + 1;
  }
  return at === out.length ? result : undefined;
}

/**
 * Blob contents by object id, for the security engine's commit and index snapshots: sizes from
 * one `git cat-file --batch-check`, contents from `git cat-file --batch` in bounded chunks. One
 * process per chunk instead of two per file.
 */
export interface BlobReader {
  /** Object sizes; `null` for a missing object; undefined when Git failed. */
  sizes(shas: readonly string[]): (number | null)[] | undefined;
  /** Contents of each blob; undefined when Git failed or the output was malformed. */
  contents(shas: readonly string[]): Map<string, Uint8Array> | undefined;
}

const OID = /^[0-9a-f]{40}$/;
const BLOB_CHUNK_BYTES = 64 * 1024 * 1024;

export function defaultBlobReader(root: string): BlobReader {
  const run = (args: string[], input: string, maxBuffer: number) =>
    spawnSync("git", args, { cwd: root, input, maxBuffer });
  return {
    sizes(shas) {
      if (shas.length === 0) return [];
      if (!shas.every((s) => OID.test(s))) return undefined;
      const r = spawnSync("git", ["cat-file", "--batch-check=%(objecttype) %(objectsize)"], {
        cwd: root,
        input: shas.map((s) => `${s}\n`).join(""),
        encoding: "utf8",
        maxBuffer: 64 * 1024 + shas.length * 128,
      });
      if (r.error || r.status !== 0) return undefined;
      return parseBatchCheck(r.stdout, shas.length)?.map((i) => (i ? i.size : null));
    },
    contents(shas) {
      const out = new Map<string, Uint8Array>();
      if (shas.length === 0) return out;
      if (!shas.every((s) => OID.test(s))) return undefined;
      const sizes = this.sizes(shas);
      if (!sizes) return undefined;
      // Chunks bounded by the sizes Git reported; maxBuffer enforces the bound on what it writes.
      let chunk: string[] = [];
      let bytes = 0;
      const flush = (): boolean => {
        if (chunk.length === 0) return true;
        const r = run(
          ["cat-file", "--batch"],
          chunk.map((s) => `${s}\n`).join(""),
          bytes + chunk.length * 128 + 1024,
        );
        if (r.error || r.status !== 0 || !r.stdout) return false;
        const buf = r.stdout as Buffer;
        let at = 0;
        for (const sha of chunk) {
          const nl = buf.indexOf(10, at);
          if (nl === -1) return false;
          const header = buf.subarray(at, nl).toString("utf8").split(" ");
          const size = Number(header[2]);
          if (header[0] !== sha || header[1] !== "blob" || !Number.isSafeInteger(size))
            return false;
          out.set(sha, new Uint8Array(buf.subarray(nl + 1, nl + 1 + size)));
          at = nl + 1 + size + 1;
        }
        chunk = [];
        bytes = 0;
        return at === buf.length;
      };
      for (const [i, sha] of shas.entries()) {
        const size = sizes[i];
        if (size === null || size === undefined) continue;
        if (bytes + size > BLOB_CHUNK_BYTES && !flush()) return undefined;
        chunk.push(sha);
        bytes += size;
      }
      return flush() ? out : undefined;
    },
  };
}

export function defaultGitRunner(root: string): GitRunner {
  return (args) => {
    const r = spawnSync("git", args as string[], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    return { status: r.error ? null : r.status, stdout: r.stdout ?? "" };
  };
}

function nulFields(stdout: string): string[] {
  return stdout.split("\0").filter((field) => field.length > 0);
}

/** Parses `git diff --cached --name-status -M -z`. */
export function parseStaged(stdout: string): StagedChange[] {
  const fields = stdout.split("\0");
  const changes: StagedChange[] = [];
  for (let i = 0; i < fields.length; ) {
    const status = fields[i]?.[0];
    if (!status) {
      i++;
      continue;
    }
    if (status === "R" || status === "C") {
      const from = fields[i + 1];
      const to = fields[i + 2];
      if (from && to) changes.push({ path: to, status, renamedFrom: from });
      i += 3;
      continue;
    }
    const file = fields[i + 1];
    if (file && (status === "A" || status === "M" || status === "D"))
      changes.push({ path: file, status });
    i += 2;
  }
  return changes;
}

export interface RepositoryOptions {
  readonly git?: GitRunner;
  /** Overrides `git diff --cached` (tests, or a host that already knows the change). */
  readonly staged?: readonly StagedChange[];
  /** Overrides how archived objects are read (tests, or a host with its own object store). */
  readonly objects?: ObjectReader;
}

export function openRepository(root: string, options: RepositoryOptions = {}): Repository {
  const absRoot = path.resolve(root);
  const realRoot = realpathSync(absRoot);
  const git = options.git ?? defaultGitRunner(absRoot);
  const objects = options.objects ?? defaultObjectReader(absRoot);
  const ancestorsCache = new Map<string, ReadonlySet<string>>();
  let available: boolean | undefined;
  let trackedCache: string[] | undefined;
  let stagedCache: readonly StagedChange[] | undefined = options.staged;
  let deletedCache: string[] | undefined;

  const abs = (rel: string): string | undefined =>
    isSafeRelativePath(rel) ? path.join(absRoot, ...rel.split("/").filter(Boolean)) : undefined;

  /** The real path, only when it stays inside the real root. */
  const contained = (rel: string): string | undefined => {
    const candidate = abs(rel);
    if (!candidate) return undefined;
    try {
      const real = realpathSync(candidate);
      return real === realRoot || real.startsWith(realRoot + path.sep) ? real : undefined;
    } catch {
      return undefined;
    }
  };

  const gitLines = (args: string[]): string[] | undefined => {
    const r = git(args);
    return r.status === 0 ? nulFields(r.stdout) : undefined;
  };

  return {
    root: absRoot,
    realRoot,
    walk(prefixes, walkOptions) {
      const ignore = new Set(walkOptions.ignoreDirectories);
      const archive = new Set(walkOptions.archiveDirectories);
      const out = new Set<string>();
      const visit = (relDir: string): void => {
        // The root itself is "" (not a valid relative path, so `abs` refuses it).
        const dir = relDir === "" ? absRoot : abs(relDir);
        if (!dir) return;
        let entries: Dirent[];
        try {
          entries = readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const rel = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
          if (entry.isDirectory()) {
            if (ignore.has(entry.name) || archive.has(entry.name)) continue;
            visit(rel);
          } else if (entry.isFile()) {
            out.add(rel);
          }
          // Symlinks are never followed or reported: a link could point outside the root.
        }
      };
      for (const prefix of prefixes) {
        const trimmed = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
        if (trimmed === "") {
          visit("");
          continue;
        }
        if (!isSafeRelativePath(trimmed)) continue;
        if (trimmed.split("/").some((s) => ignore.has(s))) continue;
        const target = abs(trimmed);
        if (!target) continue;
        try {
          const st = lstatSync(target);
          if (st.isDirectory()) visit(trimmed);
          else if (st.isFile()) out.add(trimmed);
        } catch {
          // absent prefix: nothing to walk
        }
      }
      return [...out].sort(compareStrings);
    },
    exists(rel) {
      const target = abs(rel);
      if (!target) return false;
      try {
        lstatSync(target);
        return true;
      } catch {
        return false;
      }
    },
    isDirectory(rel) {
      const target = abs(rel);
      if (!target) return false;
      try {
        return lstatSync(target).isDirectory();
      } catch {
        return false;
      }
    },
    list(rel) {
      const target = rel === "" ? absRoot : abs(rel);
      if (!target) return [];
      try {
        return readdirSync(target, { withFileTypes: true })
          .map((e) => ({ name: e.name, directory: e.isDirectory(), file: e.isFile() }))
          .sort((a, b) => compareStrings(a.name, b.name));
      } catch {
        return [];
      }
    },
    readText(rel) {
      const real = contained(rel);
      if (!real) return undefined;
      try {
        const st = lstatSync(real);
        if (!st.isFile() || st.size > MAX_TEXT_BYTES) return undefined;
        return readFileSync(real, "utf8");
      } catch {
        return undefined;
      }
    },
    readBytes(rel) {
      const real = contained(rel);
      if (!real) return undefined;
      try {
        const st = lstatSync(real);
        if (!st.isFile() || st.size > MAX_TEXT_BYTES) return undefined;
        return new Uint8Array(readFileSync(real));
      } catch {
        return undefined;
      }
    },
    size(rel) {
      const real = contained(rel);
      if (!real) return undefined;
      try {
        const st = lstatSync(real);
        return st.isFile() ? st.size : undefined;
      } catch {
        return undefined;
      }
    },
    sha256(rel) {
      const real = contained(rel);
      if (!real) return undefined;
      try {
        return createHash("sha256").update(readFileSync(real)).digest("hex");
      } catch {
        return undefined;
      }
    },
    tracked() {
      trackedCache ??= gitLines(["ls-files", "-z"]) ?? [];
      return trackedCache;
    },
    staged() {
      if (stagedCache) return stagedCache;
      const r = git(["diff", "--cached", "--name-status", "-M", "-z"]);
      stagedCache = r.status === 0 ? parseStaged(r.stdout) : [];
      return stagedCache;
    },
    deleted() {
      deletedCache ??= [
        ...new Set(
          gitLines(["log", "--diff-filter=D", "--no-renames", "--format=", "--name-only", "-z"]) ??
            [],
        ),
      ];
      return deletedCache;
    },
    gitAvailable() {
      available ??= git(["rev-parse", "--is-inside-work-tree"]).status === 0;
      return available;
    },
    isShallow() {
      const r = git(["rev-parse", "--is-shallow-repository"]);
      if (r.status !== 0) return undefined;
      const answer = r.stdout.trim();
      return answer === "true" ? true : answer === "false" ? false : undefined;
    },
    resolveCommit(ref) {
      const r = git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
      const sha = r.stdout.trim();
      return r.status === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : undefined;
    },
    ancestorsOf(commit) {
      if (!/^[0-9a-f]{40}$/.test(commit)) return undefined;
      const cached = ancestorsCache.get(commit);
      if (cached) return cached;
      const r = git(["rev-list", commit]);
      if (r.status !== 0) return undefined;
      const set = new Set(r.stdout.split("\n").filter((l) => /^[0-9a-f]{40}$/.test(l)));
      ancestorsCache.set(commit, set);
      return set;
    },
    objectInfo(specs) {
      return objects.info(specs);
    },
    blobDigests(specs, maxOutputBytes) {
      return objects.digests(specs, maxOutputBytes);
    },
  };
}
