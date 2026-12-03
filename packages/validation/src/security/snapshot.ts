/**
 * The states a security run compares: a commit, the staged index, or the working tree.
 *
 * Commit and index contents are read from Git objects, never from the working tree, so what is
 * judged is exactly what would be committed or was committed. Git runs through the injected argv
 * runner (no shell). Every path is checked to be a contained project-relative path; symbolic
 * links are reported as links and never followed.
 */
import { createHash } from "node:crypto";
import { compareStrings, isSafeRelativePath } from "../paths.ts";
import type { BlobReader, GitRunner, Repository } from "../repository.ts";

export interface FileVersion {
  readonly path: string;
  /** Content as text (binary decoded lossily, `binary` set); absent for a link, too large or unreadable. */
  readonly text?: string;
  readonly symlink?: boolean;
  /** A link's target as stored (never followed). */
  readonly target?: string;
  readonly binary?: boolean;
  readonly tooLarge?: boolean;
  readonly unreadable?: boolean;
}

export interface Snapshot {
  /** The content-addressed identity this snapshot binds to (see `Binding.head`). */
  readonly identity: string;
  /** Files in the snapshot (no links), sorted; bounded by the caller's walk. */
  list(): readonly string[];
  /** `undefined` when the path does not exist in this state. */
  read(path: string): FileVersion | undefined;
  /** Reads many paths' contents at once (one Git process per chunk); `read` then uses them. */
  prefetch?(paths: readonly string[]): void;
}

export interface ChangedPath {
  readonly path: string;
  /** A added, M modified, D deleted, R renamed, T type changed (e.g. file ↔ link). */
  readonly status: "A" | "M" | "D" | "R" | "T";
  readonly from?: string;
  readonly oldMode: string;
  readonly newMode: string;
}

const SHA = /^[0-9a-f]{40}$/;
const isLinkMode = (mode: string) => mode === "120000";

/**
 * Parses `git diff --raw -z -M --no-abbrev`. Copies are treated as additions. Paths that are not
 * contained project-relative paths are counted, never silently dropped.
 */
export function parseRawDiff(stdout: string): { changes: ChangedPath[]; unsafe: number } {
  const fields = stdout.split("\0");
  const out: ChangedPath[] = [];
  let unsafe = 0;
  for (let i = 0; i < fields.length; ) {
    const meta = fields[i];
    if (!meta?.startsWith(":")) {
      i++;
      continue;
    }
    const [oldMode = "", newMode = "", , , statusField = ""] = meta.slice(1).split(" ");
    const status = statusField[0];
    if (status === "R" || status === "C") {
      const from = fields[i + 1] ?? "";
      const to = fields[i + 2] ?? "";
      if (!isSafeRelativePath(from) || !isSafeRelativePath(to)) unsafe++;
      else
        out.push(
          status === "R"
            ? { path: to, status: "R", from, oldMode, newMode }
            : { path: to, status: "A", oldMode: "000000", newMode },
        );
      i += 3;
      continue;
    }
    const file = fields[i + 1] ?? "";
    if (file && !isSafeRelativePath(file)) unsafe++;
    else if (file && (status === "A" || status === "M" || status === "D" || status === "T"))
      out.push({ path: file, status, oldMode, newMode });
    i += 2;
  }
  return { changes: out.sort((a, b) => compareStrings(a.path, b.path)), unsafe };
}

function looksBinary(text: string): boolean {
  return text.slice(0, 8000).includes("\0");
}

interface Entry {
  readonly mode: string;
  readonly sha: string;
}

/** A snapshot over Git objects, from a `path → (mode, blob)` listing. */
function objectSnapshot(
  git: GitRunner,
  identity: string,
  entries: ReadonlyMap<string, Entry>,
  maxBytes: number,
  blobs?: BlobReader,
): Snapshot {
  const cache = new Map<string, FileVersion>();
  const decoder = new TextDecoder();
  const fromBytes = (path: string, bytes: Uint8Array): FileVersion => {
    const text = decoder.decode(bytes);
    return looksBinary(text) ? { path, binary: true, text } : { path, text };
  };
  const files = [...entries.entries()]
    .filter(([, e]) => !isLinkMode(e.mode) && e.mode !== "160000")
    .map(([p]) => p)
    .sort(compareStrings);
  return {
    identity,
    list: () => files,
    prefetch(paths) {
      if (!blobs) return;
      const wanted = paths.filter((p) => {
        const e = entries.get(p);
        return (
          e !== undefined &&
          !cache.has(p) &&
          !isLinkMode(e.mode) &&
          e.mode !== "160000" &&
          e.mode !== "unmerged"
        );
      });
      if (wanted.length === 0) return;
      const shas = [...new Set(wanted.map((p) => (entries.get(p) as Entry).sha))];
      const sizes = blobs.sizes(shas);
      if (!sizes) return;
      const size = new Map(shas.map((s, i) => [s, sizes[i]]));
      const small = shas.filter((s) => {
        const n = size.get(s);
        return n !== null && n !== undefined && n <= maxBytes;
      });
      const contents = blobs.contents(small);
      if (!contents) return;
      for (const p of wanted) {
        const sha = (entries.get(p) as Entry).sha;
        const n = size.get(sha);
        if (n === null || n === undefined) cache.set(p, { path: p, unreadable: true });
        else if (n > maxBytes) cache.set(p, { path: p, tooLarge: true });
        else {
          const bytes = contents.get(sha);
          if (bytes) cache.set(p, fromBytes(p, bytes));
        }
      }
    },
    read(path) {
      const entry = entries.get(path);
      if (!entry) return undefined;
      const cached = cache.get(path);
      if (cached) return cached;
      let version: FileVersion;
      if (isLinkMode(entry.mode)) {
        const blob = git(["cat-file", "blob", entry.sha]);
        version = {
          path,
          symlink: true,
          ...(blob.status === 0 && { target: blob.stdout.slice(0, 4096) }),
        };
      } else if (entry.mode === "160000") version = { path, binary: true };
      else {
        const size = git(["cat-file", "-s", entry.sha]);
        const bytes = Number.parseInt(size.stdout.trim(), 10);
        if (size.status !== 0 || !Number.isFinite(bytes)) version = { path, unreadable: true };
        else if (bytes > maxBytes) version = { path, tooLarge: true };
        else {
          const blob = git(["cat-file", "blob", entry.sha]);
          version =
            blob.status !== 0
              ? { path, unreadable: true }
              : looksBinary(blob.stdout)
                ? { path, binary: true, text: blob.stdout }
                : { path, text: blob.stdout };
        }
      }
      cache.set(path, version);
      return version;
    },
  };
}

/** `git ls-tree -r -z --full-tree <commit>`; undefined when Git cannot list it. */
export function commitSnapshot(
  git: GitRunner,
  commit: string,
  maxBytes: number,
  blobs?: BlobReader,
): Snapshot | undefined {
  if (!SHA.test(commit)) return undefined;
  const r = git(["ls-tree", "-r", "-z", "--full-tree", commit]);
  if (r.status !== 0) return undefined;
  const entries = new Map<string, Entry>();
  for (const record of r.stdout.split("\0")) {
    const tab = record.indexOf("\t");
    if (tab === -1) continue;
    const [mode = "", , sha = ""] = record.slice(0, tab).split(" ");
    const path = record.slice(tab + 1);
    if (isSafeRelativePath(path) && SHA.test(sha)) entries.set(path, { mode, sha });
  }
  return objectSnapshot(git, commit, entries, maxBytes, blobs);
}

/** The staged index (`git ls-files -s -z`); its identity is the digest of that listing. */
export function indexSnapshot(
  git: GitRunner,
  maxBytes: number,
  blobs?: BlobReader,
): Snapshot | undefined {
  const r = git(["ls-files", "-s", "-z"]);
  if (r.status !== 0) return undefined;
  const entries = new Map<string, Entry>();
  for (const record of r.stdout.split("\0")) {
    const tab = record.indexOf("\t");
    if (tab === -1) continue;
    const [mode = "", sha = "", stage = "0"] = record.slice(0, tab).split(" ");
    const path = record.slice(tab + 1);
    // An unmerged path (stage > 0) has no single staged content: read as unreadable.
    if (!isSafeRelativePath(path) || !SHA.test(sha)) continue;
    entries.set(path, stage === "0" ? { mode, sha } : { mode: "unmerged", sha });
  }
  const identity = `index:${createHash("sha256").update(r.stdout).digest("hex")}`;
  const snapshot = objectSnapshot(git, identity, entries, maxBytes, blobs);
  return {
    ...snapshot,
    read(path) {
      return entries.get(path)?.mode === "unmerged"
        ? { path, unreadable: true }
        : snapshot.read(path);
    },
  };
}

/** The working tree: tracked files when Git is available, else a walk; links never followed. */
export function worktreeSnapshot(
  repo: Repository,
  ignoreDirectories: readonly string[],
  maxBytes: number,
): Snapshot {
  const walked = repo.walk([""], { ignoreDirectories, archiveDirectories: [] });
  let files = walked;
  if (repo.gitAvailable()) {
    const tracked = new Set(repo.tracked());
    if (tracked.size > 0) files = walked.filter((p) => tracked.has(p));
  }
  const present = new Set(files);
  const head = repo.gitAvailable() ? repo.resolveCommit("HEAD") : undefined;
  return {
    identity: `worktree:${head ?? "none"}`,
    list: () => files,
    read(path) {
      if (!present.has(path)) return undefined;
      const size = repo.size(path);
      if (size === undefined) return { path, unreadable: true };
      if (size > maxBytes) return { path, tooLarge: true };
      const text = repo.readText(path);
      if (text === undefined) return { path, unreadable: true };
      return looksBinary(text) ? { path, binary: true, text } : { path, text };
    },
  };
}

export const EMPTY_SNAPSHOT: Snapshot = {
  identity: "empty",
  list: () => [],
  read: () => undefined,
};
