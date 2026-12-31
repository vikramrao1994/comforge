/**
 * What a checkout says about its own setup, read locally: no network, no credential helper, no
 * process of the repository's. `onboarding inspect` and `orient` use it where `doctor` would also ask
 * `gh` and the remote; the states and capability reports are doctor's own (`onboardingReport`).
 */
import { accessSync, constants, existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  CONFIG_FILE,
  type ComforgeConfig,
  parseConfig,
  readWorkingConfig,
  trustedChanges,
} from "./config.ts";
import { type OnboardingReport, onboardingReport } from "./diagnostics.ts";
import { type BaseSource, baseSource, locateRepository, sha256 } from "./repository.ts";
import { gitRun, guardedRuntime, type Runtime } from "./runtime.ts";

export const readText = (root: string, rel: string): string | null => {
  try {
    return readFileSync(path.join(root, rel), "utf8");
  } catch {
    return null;
  }
};

/** The first part of `rel` that is a symlink, or null. A plan never writes through one. */
export function linkIn(root: string, rel: string): string | null {
  const parts = rel.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const at = parts.slice(0, i).join("/");
    try {
      if (lstatSync(path.join(root, at)).isSymbolicLink()) return at;
    } catch {
      return null;
    }
  }
  return null;
}

/** Whether an executable of that name is on PATH, found without starting it. */
export function onPath(rt: Runtime, name: string): boolean {
  return (rt.env.PATH ?? "").split(path.delimiter).some((dir) => {
    if (!dir) return false;
    try {
      const file = path.join(dir, name);
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

export interface LocalState {
  root: string;
  commonDir: string;
  /** This checkout's own Git directory: a linked worktree has another than its repository. */
  gitDir: string;
  head: string | null;
  branch: string | null;
  /** Uncommitted changes; null where they were not asked for. */
  changes: number | null;
  working: ComforgeConfig | null;
  configProblem: string | null;
  trusted: ComforgeConfig | null;
  /** `<remote>/<branch>` the working configuration names, and its commit as last fetched. */
  baseRef: string | null;
  baseCommit: string | null;
  baseDigest: string | null;
  /** The working copy names another base than the committed configuration does. */
  baseMoved: boolean;
  /** What the remote's default branch names instead, or null. */
  otherBase: string | null;
  /** Who says that this is the base; see `baseSource`. */
  baseSource: BaseSource | null;
  baseUnknown: boolean;
  report: OnboardingReport;
  /** present, absent, or unknown: a `gh` login is only asked about by doctor. */
  credential: "present" | "absent" | "unknown";
}

/** There, as a file or anything else, also where it cannot be read, or a file stands where its directory would be. */
export const present = (root: string, rel: string): boolean => {
  try {
    return lstatSync(path.join(root, rel), { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
};

export function readLocalState(
  given: Runtime,
  resolvable: (specifier: string) => boolean,
  /**
   * Comparing the working tree lets Git run a filter that the checkout's own settings name, so only
   * `orient`, which an agent runs in its own repository, asks for it; inspecting a folder never does.
   */
  options: { changes?: boolean } = {},
): LocalState {
  const rt = guardedRuntime(given);
  const { root, commonDir } = locateRepository(rt);
  const read = (args: string[]) => {
    const r = gitRun(rt, root, args);
    return r.status === 0 ? r.stdout.trim() || null : null;
  };
  let working: ComforgeConfig | null = null;
  let configProblem: string | null = null;
  if (existsSync(path.join(root, CONFIG_FILE)))
    try {
      working = readWorkingConfig(root);
    } catch (error) {
      configProblem = error instanceof Error ? error.message : String(error);
    }
  const baseRef = working ? `${working.repository.remote}/${working.repository.baseBranch}` : null;
  const baseCommit = baseRef
    ? read(["rev-parse", "--verify", "--quiet", `refs/remotes/${baseRef}^{commit}`])
    : null;
  const shown = baseRef
    ? gitRun(rt, root, ["show", `refs/remotes/${baseRef}:${CONFIG_FILE}`])
    : null;
  /**
   * The working copy only says where the base is, so an uncommitted edit cannot move it: the committed
   * configuration has to name the same. Where the remote's default branch names another one, both can be
   * meant (a release branch with a base of its own): the owner confirms that in the clone (`baseSource`).
   */
  const named = (at: string): string | null => {
    const r = gitRun(rt, root, ["show", `${at}:${CONFIG_FILE}`]);
    try {
      const own = r.status === 0 ? parseConfig(r.stdout, at).repository : null;
      return own ? `${own.remote}/${own.baseBranch}` : null;
    } catch {
      return null;
    }
  };
  const byDefault = working ? named(`refs/remotes/${working.repository.remote}/HEAD`) : null;
  const committed = working ? (named("HEAD") ?? byDefault) : null;
  const baseMoved = committed !== null && committed !== baseRef;
  const source = working ? baseSource(rt, root, working.repository) : null;
  const otherBase = !baseMoved && source?.source === "differs" ? source.defaultBranchNames : null;
  /** The base has the file, and a partial clone does not have its content. */
  const baseUnknown =
    shown !== null &&
    shown.status !== 0 &&
    read(["ls-tree", "--name-only", `refs/remotes/${baseRef}`, "--", CONFIG_FILE]) !== null;
  const trustedText = shown?.status === 0 && !baseMoved ? shown.stdout : null;
  let trusted: ComforgeConfig | null = null;
  try {
    if (trustedText !== null) trusted = parseConfig(trustedText, `${CONFIG_FILE} on ${baseRef}`);
  } catch {}
  const trustedChanged = trusted && working ? trustedChanges(trusted, working) : [];
  const login = working?.security.credentials;
  const credential = !login
    ? "unknown"
    : login.source === "env"
      ? rt.env[login.variable]
        ? "present"
        : "absent"
      : "unknown";
  const missingTools = (working?.validation.commands ?? [])
    .map((c) => c.run[0] as string)
    .filter((exe) => (exe.includes("/") ? !existsSync(path.resolve(root, exe)) : !onPath(rt, exe)));
  const report = onboardingReport(rt, {
    root,
    working,
    trustedText,
    trustedChanged,
    lifecycleReady:
      trusted !== null &&
      trustedChanged.length === 0 &&
      credential === "present" &&
      missingTools.length === 0 &&
      !!trusted.security.authorization,
    credentialPresent: credential === "present",
    missingTools: [...new Set(missingTools)],
    resolvable,
    offline: true,
  });
  // Compared with the repository's own filters, in a repository the person works in. A failure is unknown,
  // never "no changes".
  const status = options.changes
    ? gitRun(rt, root, ["status", "--porcelain", "--untracked-files=normal"])
    : null;
  const changes = status?.status === 0 ? status.stdout.split("\n").filter(Boolean).length : null;
  return {
    root,
    commonDir,
    gitDir: path.resolve(root, read(["rev-parse", "--absolute-git-dir"]) ?? commonDir),
    head: read(["rev-parse", "--verify", "--quiet", "HEAD"]),
    branch: read(["symbolic-ref", "--quiet", "--short", "HEAD"]),
    changes,
    working,
    configProblem,
    trusted,
    baseRef,
    baseCommit,
    baseDigest: trustedText === null ? null : sha256(trustedText),
    baseMoved,
    otherBase,
    baseSource: baseMoved ? null : (source?.source ?? null),
    baseUnknown,
    report,
    credential,
  };
}
