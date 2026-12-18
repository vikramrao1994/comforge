import { mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * One state directory per repository on this account (issue #175, AUTH-07).
 *
 * Within one state directory, any number of dispatcher processes agree through the ledger's
 * compare-and-swap (claims, leases, spent nonces). Two state directories for one repository do
 * not: each keeps its own nonce ledger, so one owner-signed grant could be spent in both and the
 * same work launched twice. This registry, one file per repository id in a directory private to
 * the account, refuses the second state directory before it records or runs anything.
 *
 * What it does not do, and the guide says so: it cannot see another operating-system account or
 * another machine. A deployment with more than one of those per repository is unsupported, and
 * nothing here claims exactly-once execution across them.
 */

export const OWNER_SCHEMA = "comforge-dispatch-owner/v1";

export interface FencedRepository {
  repository: string;
  repositoryId: number;
}

export interface FenceConflict extends FencedRepository {
  /** The state directory that holds the repository; null when its entry cannot be read. */
  owner: string | null;
}

/**
 * The directory's real path, the same before and after it is created: the nearest existing
 * ancestor is resolved (a temporary or home directory behind a link) and the rest appended.
 */
function canonical(dir: string): string {
  let head = path.resolve(dir);
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync(head), ...tail.reverse());
    } catch {
      const up = path.dirname(head);
      if (up === head) return path.resolve(dir);
      tail.push(path.basename(head));
      head = up;
    }
  }
}

const entryOf = (registry: string, id: number) => path.join(registry, `${id}.json`);

function ownerIn(file: string): string | null {
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as {
      schema?: unknown;
      stateDirectory?: unknown;
    };
    return v.schema === OWNER_SCHEMA && typeof v.stateDirectory === "string"
      ? v.stateDirectory
      : null;
  } catch {
    return null;
  }
}

/**
 * Claims each repository for `stateDirectory`, or reports which another directory holds. A claim
 * is an exclusive create, so two first claims cannot both win. Claiming what this directory
 * already holds changes nothing.
 */
export function fenceRepositories(input: {
  registry: string;
  stateDirectory: string;
  repositories: readonly FencedRepository[];
  now?: () => string;
}): { ok: boolean; conflicts: FenceConflict[] } {
  mkdirSync(input.registry, { recursive: true, mode: 0o700 });
  const mine = canonical(input.stateDirectory);
  const conflicts: FenceConflict[] = [];
  for (const r of input.repositories) {
    const file = entryOf(input.registry, r.repositoryId);
    try {
      writeFileSync(
        file,
        `${JSON.stringify({
          schema: OWNER_SCHEMA,
          repositoryId: r.repositoryId,
          repository: r.repository,
          stateDirectory: mine,
          at: input.now?.() ?? new Date().toISOString(),
        })}\n`,
        { flag: "wx", mode: 0o600 },
      );
      continue;
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST") throw error;
    }
    const owner = ownerIn(file);
    if (owner !== mine) conflicts.push({ ...r, owner });
  }
  return { ok: conflicts.length === 0, conflicts };
}

/** Gives up what `stateDirectory` holds; another directory's entries are left as they are. */
export function releaseRepositories(input: {
  registry: string;
  stateDirectory: string;
  repositories: readonly FencedRepository[];
}): { released: number[] } {
  const mine = canonical(input.stateDirectory);
  const released: number[] = [];
  for (const r of input.repositories) {
    const file = entryOf(input.registry, r.repositoryId);
    if (ownerIn(file) !== mine) continue;
    try {
      unlinkSync(file);
      released.push(r.repositoryId);
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
    }
  }
  return { released };
}
