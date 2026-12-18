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
  /**
   * 0.4.0 (revision, R2): regular `.env*` files in the checkout, by name (at most 50; templates
   * such as `.env.example` left out). Whether each is committed is the caller's question: one the
   * repository does not track was provisioned into the checkout.
   */
  envFiles: string[];
}

export const DEFAULT_MAX_ENTRIES = 200_000;

const ENV_NAME = /^\.env(?:$|[.-])/i;
const ENV_TEMPLATE = /\.(?:example|sample|template|dist|defaults?)$/i;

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
  const envFiles: string[] = [];
  let scanned = 0;
  const name = (abs: string) => path.relative(root, abs).split(path.sep).join("/").slice(0, 160);
  // Depth-first over the whole tree, installed packages included: a link one level down is a
  // link all the same. Bounded by `max` entries, and refused when the bound is reached.
  const stack: string[] = [root];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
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
        return { ok: false, problems: problems.slice(0, 20), scanned: max, envFiles };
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
      if (st.isDirectory()) stack.push(abs);
      else if (
        st.isFile() &&
        ENV_NAME.test(entry) &&
        !ENV_TEMPLATE.test(entry) &&
        envFiles.length < 50
      )
        envFiles.push(name(abs));
    }
  }
  return { ok: problems.length === 0, problems: problems.slice(0, 20), scanned, envFiles };
}
