import { lstatSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";

/**
 * The governed checkout's boundary (issue #175, SEC-01): before an agent is launched in it, no
 * link in it may resolve outside it. A checkout setup that links the primary checkout's `.env`
 * (or anything in the home directory) into the agent's workspace hands the agent what the
 * isolated checkout exists to keep from it, whatever its environment and permission lists say.
 *
 * Reads metadata only: link targets are resolved, never opened, and no file content is read.
 * What it reports is the link's name inside the checkout and the kind of problem, never where
 * the link points. Bounded, and fail-closed when the bound is reached.
 *
 * Not checked, and not claimed: hard links (they cannot be told from a copy), files the setup
 * copied rather than linked, and what a process started later in the checkout does. This is a
 * check on the workspace, not an operating-system sandbox.
 */

export interface BoundaryProblem {
  /** `env-link`: a `.env*` link leaving the checkout; `link-outside`: any other such link. */
  problem: "env-link" | "link-outside" | "unreadable" | "scan-incomplete";
  /** The path inside the checkout (POSIX separators, at most 160 characters). */
  name: string;
}

export interface BoundaryReport {
  ok: boolean;
  problems: BoundaryProblem[];
  /** Entries examined. */
  scanned: number;
}

export const DEFAULT_MAX_ENTRIES = 200_000;

/** Directories whose contents are never the agent's work tree: Git's own, and installed packages. */
const SHALLOW = new Set(["node_modules"]);

const ENV_NAME = /^\.env(?:$|[.-])/i;

function inside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Where a link points, resolved without opening it; a dangling link by its own text. */
function resolvedTarget(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(path.dirname(file), readlinkSync(file));
  }
}

export function scanCheckoutBoundary(
  checkout: string,
  options: { maxEntries?: number } = {},
): BoundaryReport {
  const max = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const root = realpathSync(checkout);
  const problems: BoundaryProblem[] = [];
  let scanned = 0;
  const name = (abs: string) => path.relative(root, abs).split(path.sep).join("/").slice(0, 160);
  // Depth-first; `shallow` directories are listed (their own links are checked: a workspace or a
  // package manager's link lives there) but not descended into.
  const stack: { dir: string; shallow: boolean }[] = [{ dir: root, shallow: false }];
  while (stack.length > 0) {
    const { dir, shallow } = stack.pop() as { dir: string; shallow: boolean };
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      problems.push({ problem: "unreadable", name: name(dir) || "." });
      continue;
    }
    for (const entry of entries) {
      scanned += 1;
      if (scanned > max) {
        problems.push({ problem: "scan-incomplete", name: "." });
        return { ok: false, problems: problems.slice(0, 20), scanned: max };
      }
      // The checkout's own Git metadata is watched separately (its config and hooks).
      if (dir === root && entry === ".git") continue;
      const abs = path.join(dir, entry);
      let st: ReturnType<typeof lstatSync>;
      try {
        st = lstatSync(abs);
      } catch {
        problems.push({ problem: "unreadable", name: name(abs) });
        continue;
      }
      if (st.isSymbolicLink()) {
        let target: string;
        try {
          target = resolvedTarget(abs);
        } catch {
          problems.push({ problem: "unreadable", name: name(abs) });
          continue;
        }
        if (!inside(root, target))
          problems.push({
            problem: ENV_NAME.test(entry) ? "env-link" : "link-outside",
            name: name(abs),
          });
        continue;
      }
      if (!st.isDirectory()) continue;
      if (shallow) {
        // A scoped package directory (`@scope/name`) is one level deeper, and still shallow.
        if (entry.startsWith("@")) stack.push({ dir: abs, shallow: true });
        continue;
      }
      stack.push({ dir: abs, shallow: SHALLOW.has(entry) });
    }
  }
  return { ok: problems.length === 0, problems: problems.slice(0, 20), scanned };
}
