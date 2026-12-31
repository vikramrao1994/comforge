/**
 * What a checkout says about its own setup, read locally: no network, no credential helper, no
 * process of the repository's. `onboarding inspect` and `orient` use it where `doctor` would also ask
 * `gh` and the remote; the states and capability reports are doctor's own (`onboardingReport`).
 */
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import path from "node:path";
import {
  CONFIG_FILE,
  type ComforgeConfig,
  parseConfig,
  readWorkingConfig,
  trustedChanges,
} from "./config.ts";
import { type OnboardingReport, onboardingReport } from "./diagnostics.ts";
import { fail } from "./errors.ts";
import { type BaseSource, baseSource, locateRepository, sha256 } from "./repository.ts";
import { gitRun, guardedRuntime, programsNamedIn, type Runtime } from "./runtime.ts";

/** More than any file a setup reads; what is larger is not one of them. */
const MAX_BYTES = 8 * 1024 * 1024;
/** Whether it can be read to its end: a link to a device or a pipe never does. */
export const isOrdinary = (file: string): boolean => {
  try {
    const at = statSync(file);
    return at.isDirectory() || (at.isFile() && at.size <= MAX_BYTES);
  } catch {
    // Not there, or not readable: the read itself says so.
    return true;
  }
};
export const readText = (root: string, rel: string): string | null => {
  try {
    if (!isOrdinary(path.join(root, rel))) return null;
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
  /** The record of an apply is a file of a commit: then it is nobody's record. */
  committedRecord: boolean;
  head: string | null;
  branch: string | null;
  /** Settings of this clone that would make Git start a program; asked for together with `changes`. */
  programs: string[];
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
  /** Files of the setup in this checkout that are not on the base branch as they are here. */
  draft: string[];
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

/** Every file at a fixed place that a setup or an orientation reads. */
export const READ_FILES = [
  "package.json",
  "tsconfig.json",
  "deno.json",
  "bun.lock",
  "bun.lockb",
  "pnpm-lock.yaml",
  "yarn.lock",
  "package-lock.json",
  "pnpm-workspace.yaml",
  "go.mod",
  "go.work",
  "Cargo.toml",
  "pyproject.toml",
  "setup.py",
  "pytest.ini",
  "Makefile",
  CONFIG_FILE,
  "comforge.architecture.json",
  "comforge.hygiene.json",
  "comforge.security.json",
  "comforge.consumer.json",
  "context/routing.json",
  ".mcp.json",
  ".codex/config.toml",
  "opencode.json",
  "opencode.jsonc",
  ".opencode/opencode.json",
  ".opencode/opencode.jsonc",
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".codex/hooks.json",
  ".claude/skills/comforge-skills.json",
  ".agents/skills/comforge-skills.json",
];
const SETUP_FILES = [
  CONFIG_FILE,
  "comforge.architecture.json",
  "comforge.hygiene.json",
  "comforge.security.json",
];
const SKILL_PLACES = [".claude/skills", ".agents/skills"];
/**
 * Compared by Git's own object names, computed here: comparing the working tree through Git would let it
 * run a filter of the folder. A checkout that is only behind the base has no draft.
 */
function draftOf(
  root: string,
  read: (args: string[]) => string | null,
  base: string,
  head: string | null,
): string[] {
  const skills = SKILL_PLACES.flatMap((dir) => {
    try {
      return readdirSync(path.join(root, dir))
        .filter((n) => n.startsWith("comforge-"))
        .map((n) => (n.endsWith(".json") ? `${dir}/${n}` : `${dir}/${n}/SKILL.md`));
    } catch {
      return [];
    }
  });
  const files = [...SETUP_FILES, ...skills].flatMap((rel) => {
    try {
      return linkIn(root, rel) || !isOrdinary(path.join(root, rel))
        ? []
        : [{ rel, bytes: readFileSync(path.join(root, rel)) }];
    } catch {
      return [];
    }
  });
  const at = (commit: string) =>
    new Map(
      (read(["ls-tree", "-r", commit, "--", ...SETUP_FILES, ...SKILL_PLACES]) ?? "")
        .split("\n")
        .flatMap((l) => {
          const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(l);
          return m ? [[m[2] as string, m[1] as string] as const] : [];
        }),
    );
  const [onBase, onHead] = [at(base), head ? at(head) : new Map<string, string>()];
  const merged = head !== null && (head === base || read(["merge-base", head, base]) === head);
  const name = (bytes: Buffer, like: string | undefined) =>
    createHash(like?.length === 64 ? "sha256" : "sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex");
  return files
    .filter(({ rel, bytes }) => {
      if (name(bytes, onBase.get(rel)) === onBase.get(rel)) return false;
      return !merged || name(bytes, onHead.get(rel)) !== onHead.get(rel);
    })
    .map((f) => f.rel);
}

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
  const endless = READ_FILES.find((f) => !isOrdinary(path.join(root, f)));
  if (endless)
    fail(
      "conflict",
      `${endless} is no ordinary file (a device, a pipe or more than 8 MiB): it is not read`,
      {
        reason: "NOT_A_FILE",
        path: endless,
        action: "look at what it is, and move it away",
      },
    );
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
  // Where the clone's own settings would start a program for that, it stays unknown.
  const programs = options.changes ? programsNamedIn(given, root) : [];
  const status =
    options.changes && programs.length === 0
      ? gitRun(rt, root, ["status", "--porcelain", "--untracked-files=normal"])
      : null;
  const changes = status?.status === 0 ? status.stdout.split("\n").filter(Boolean).length : null;
  const head = read(["rev-parse", "--verify", "--quiet", "HEAD"]);
  return {
    root,
    commonDir,
    committedRecord:
      read(["ls-files", "--", ".comforge/onboarding/onboarding-apply.json"]) !== null,
    gitDir: path.resolve(root, read(["rev-parse", "--absolute-git-dir"]) ?? commonDir),
    head,
    branch: read(["symbolic-ref", "--quiet", "--short", "HEAD"]),
    changes,
    working,
    configProblem,
    trusted,
    baseRef,
    baseCommit,
    baseDigest: trustedText === null ? null : sha256(trustedText),
    programs,
    baseMoved,
    otherBase,
    baseSource: baseMoved ? null : (source?.source ?? null),
    baseUnknown,
    draft: baseCommit ? draftOf(root, read, baseCommit, head) : [],
    report,
    credential,
  };
}
