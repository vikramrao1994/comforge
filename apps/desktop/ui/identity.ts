/**
 * One repository's identity, kept apart in its three forms (issue #206 §1):
 *
 * - the **key** of the local dispatch configuration (`repositories.<key>`), which every
 *   dispatcher route (`policy`, `doctor`, a source's list) names a repository by;
 * - the **GitHub identity**: `owner/name` and the numeric repository id, which survives a rename;
 * - the **checkout**: the folder this computer works in.
 *
 * Onboarding makes a short key (`widgets` for `example/widgets`), so a key is never derived
 * from a name, nor a name from a key. A job names its repository by GitHub identity; it is matched
 * to a key by the numeric id, and only when the name agrees too. Nothing here guesses: no first
 * match, no case folding of a key, no match on a display string. Every failure says what to do.
 */
import type { DispatchConfig, RepositoryEntry } from "./types.ts";

/** A configuration key as the engine accepts it: never `owner/name` (a key has no slash). */
export const KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const NAME_PATTERN = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

export interface ResolvedRepository {
  ok: true;
  key: string;
  repository: string;
  repositoryId: number;
  checkout: string;
  entry: RepositoryEntry;
}

export type IdentityProblem =
  /** No dispatch configuration has been read or saved. */
  | "not-configured"
  /** Not a key the engine accepts (for example `owner/name`). */
  | "invalid-key"
  /** No entry under this key, or no entry for this repository id. */
  | "missing"
  /** More than one entry claims the same repository id or name. */
  | "ambiguous"
  /** The id is routed, under a different name: renamed, or a look-alike. */
  | "mismatch";

export interface IdentityFailure {
  ok: false;
  problem: IdentityProblem;
  /** Plain words: what is wrong. Names only, never a path or a value. */
  message: string;
  /** The one next step. */
  recovery: string;
}

export type Resolution = ResolvedRepository | IdentityFailure;

const failure = (problem: IdentityProblem, message: string, recovery: string): IdentityFailure => ({
  ok: false,
  problem,
  message,
  recovery,
});

function resolved(key: string, entry: RepositoryEntry): ResolvedRepository {
  return {
    ok: true,
    key,
    repository: entry.repository,
    repositoryId: entry.repositoryId,
    checkout: entry.checkout,
    entry,
  };
}

/** A repository by the key it is routed under: what `dispatch policy` and `doctor` are asked with. */
export function byKey(
  config: DispatchConfig | null | undefined,
  key: string | null | undefined,
): Resolution {
  if (!config)
    return failure(
      "not-configured",
      "No dispatch configuration is saved yet.",
      "Add this repository's route under Automation.",
    );
  if (!key)
    return failure(
      "missing",
      "This repository is not routed on this computer.",
      "Add its route under Automation.",
    );
  if (!KEY_PATTERN.test(key))
    return failure(
      "invalid-key",
      `"${key}" is not a route key.`,
      "Open the repository from Repositories, where its key is listed.",
    );
  const entry = Object.hasOwn(config.repositories, key) ? config.repositories[key] : undefined;
  if (!entry)
    return failure(
      "missing",
      `No route named "${key}" in the dispatch configuration.`,
      "Reload the configuration, or add the route again under Automation.",
    );
  const twins = Object.entries(config.repositories).filter(
    ([, e]) => e.repositoryId === entry.repositoryId,
  );
  if (twins.length > 1)
    return failure(
      "ambiguous",
      `${entry.repository} is routed under ${twins.length} keys (${twins.map(([k]) => k).join(", ")}).`,
      "Remove the extra routes so one key remains.",
    );
  return resolved(key, entry);
}

/**
 * The route of a repository a job names by GitHub identity. The numeric id decides; the name must
 * agree (case-insensitively, as GitHub names do): a different name under the same id is a rename
 * or a look-alike, and is refused rather than followed.
 */
export function byIdentity(
  config: DispatchConfig | null | undefined,
  identity: { repository?: unknown; repositoryId?: unknown },
): Resolution {
  if (!config)
    return failure(
      "not-configured",
      "No dispatch configuration is saved yet.",
      "Add this repository's route under Repositories.",
    );
  const name =
    typeof identity.repository === "string" && NAME_PATTERN.test(identity.repository)
      ? identity.repository
      : null;
  const id =
    typeof identity.repositoryId === "number" &&
    Number.isSafeInteger(identity.repositoryId) &&
    identity.repositoryId > 0
      ? identity.repositoryId
      : null;
  if (id === null)
    return failure(
      "missing",
      "The job does not name a repository id.",
      "Inspect the job; a job without its repository id is never authorized.",
    );
  const matches = Object.entries(config.repositories).filter(([, e]) => e.repositoryId === id);
  if (matches.length === 0)
    return failure(
      "missing",
      `${name ?? `Repository ${id}`} is not routed on this computer.`,
      "Add its route under Repositories, then review the job again.",
    );
  if (matches.length > 1)
    return failure(
      "ambiguous",
      `${name ?? `Repository ${id}`} is routed under ${matches.length} keys (${matches.map(([k]) => k).join(", ")}).`,
      "Remove the extra routes so one key remains, then review the job again.",
    );
  const [key, entry] = matches[0] as [string, RepositoryEntry];
  if (name === null || entry.repository.toLowerCase() !== name.toLowerCase())
    return failure(
      "mismatch",
      `The job names ${name ?? "no repository"}, but repository id ${id} is routed as ${entry.repository}.`,
      "If the repository was renamed, update its route under Repositories; otherwise do not approve this job.",
    );
  return resolved(key, entry);
}
