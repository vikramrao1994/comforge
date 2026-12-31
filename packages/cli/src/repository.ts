import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import {
  CONFIG_FILE,
  type ComforgeConfig,
  parseConfig,
  readWorkingConfig,
  trustedChanges,
  trustedPart,
} from "./config.ts";
import { CliError, fail } from "./errors.ts";
import { canonical } from "./json.ts";
import { git, gitRun, type Runtime } from "./runtime.ts";

export interface Repository {
  /** The primary checkout's top-level directory. */
  root: string;
  /** The Git common directory (shared by every clone's state lookups from this checkout). */
  commonDir: string;
}

/** The root has to hold the folder asked from, and its own `.git` has to lead to the Git directory in use. */
function isOwnRoot(root: string, cwd: string, gitDir: string): boolean {
  try {
    const [top, here] = [realpathSync(root), realpathSync(cwd)];
    if (here !== top && !here.startsWith(top + path.sep)) return false;
    const dot = path.join(top, ".git");
    const named = statSync(dot).isDirectory()
      ? dot
      : path.resolve(
          top,
          readFileSync(dot, "utf8")
            .replace(/^gitdir: /, "")
            .replace(/\r?\n$/, ""),
        );
    return realpathSync(named) === realpathSync(gitDir);
  } catch {
    return false;
  }
}

export function locateRepository(rt: Runtime, cwd = rt.cwd): Repository {
  // Each asked by itself: a directory's name can hold a line break.
  const ask = (what: string) => {
    const r = gitRun(rt, cwd, ["rev-parse", what]);
    if (r.status !== 0) fail("usage", `${cwd} is not inside a Git repository`, { cwd });
    return r.stdout.replace(/\r?\n$/, "");
  };
  const root = ask("--show-toplevel");
  const commonDir = path.resolve(cwd, ask("--git-common-dir"));
  if (!isOwnRoot(root, cwd, ask("--absolute-git-dir")))
    fail(
      "usage",
      "the Git settings of this folder name another folder as its working tree; Comforge reads and writes only in the folder itself",
      {
        reason: "OTHER_WORKTREE",
        action: "git config --local --unset core.worktree, if you do not know why it is set",
      },
    );
  return { root, commonDir };
}

/**
 * The local Git setting an isolated checkout carries back to the primary checkout that created
 * it. Lifecycle state and the write ledger live in the primary's Git directory, so a command run
 * in the checkout finds neither; this lets it say where to run instead of only "not found". It is
 * a pointer for the message, never a place state is read from: one state store, one ledger.
 */
export const PRIMARY_CHECKOUT_KEY = "comforge.primaryCheckout";

/** The primary checkout this repository was created from by `start`/`revise`, or null. */
export function primaryCheckoutOf(rt: Runtime, root: string): string | null {
  const r = gitRun(rt, root, ["config", "--local", "--get", PRIMARY_CHECKOUT_KEY]);
  const value = r.status === 0 ? r.stdout.trim() : "";
  return value && path.resolve(value) !== path.resolve(root) ? value : null;
}

/** "No local state" for an initiative, naming the primary checkout when this is a clone of one. */
export function noLocalState(rt: Runtime, root: string, id: string, hint: string): never {
  const primary = primaryCheckoutOf(rt, root);
  if (primary)
    return fail(
      "not-found",
      `${id} has no local state in this checkout: it is an isolated checkout of ${primary}, where comforge keeps the lifecycle state and ledger; run this command from ${primary}`,
      { initiative: id, primaryCheckout: primary },
    );
  return fail("not-found", `${id} has no local state${hint}`, { initiative: id });
}

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const established = new WeakSet<ComforgeConfig>();
/**
 * Whether a configuration was read from a commit the CLI chose, not from the working tree. A credential
 * goes to the API origin a configuration names, so a GitHub client opens for no other.
 */
export const isEstablished = (config: ComforgeConfig): boolean => established.has(config);
/** For an embedding host that holds the trusted configuration itself (it never reads one from a checkout). */
export const establish = (config: ComforgeConfig): ComforgeConfig => {
  established.add(config);
  return config;
};

/** The trusted configuration: the committed file at `revision`, never the working tree. */
export function trustedConfigAt(
  rt: Runtime,
  root: string,
  revision: string,
): { config: ComforgeConfig; digest: string } {
  const r = gitRun(rt, root, ["show", `${revision}:${CONFIG_FILE}`]);
  if (r.status !== 0)
    throw new CliError(
      "config-missing",
      `${CONFIG_FILE} is not committed at ${revision}; the owner merges it first (comforge init writes it)`,
      { revision },
    );
  const config = parseConfig(r.stdout, `${CONFIG_FILE} at ${revision.slice(0, 12)}`);
  established.add(config);
  return { config, digest: sha256(canonical(trustedPart(config))) };
}

/**
 * Refuses publication of a candidate whose working configuration changes a trusted section:
 * repository text cannot grant itself a target, capability, credential, validation or
 * namespace. Returns the candidate's own configuration for its untrusted settings.
 */
export function requireTrustedUnchanged(trusted: ComforgeConfig, checkout: string): ComforgeConfig {
  let candidate: ComforgeConfig;
  try {
    candidate = readWorkingConfig(checkout);
  } catch (error) {
    if (error instanceof CliError && error.code === "config-missing")
      fail("untrusted-config-change", `the candidate removed ${CONFIG_FILE}`);
    if (error instanceof CliError && error.code === "config-invalid")
      fail("untrusted-config-change", `the candidate's ${CONFIG_FILE} is invalid`, error.detail);
    throw error;
  }
  const changed = trustedChanges(trusted, candidate);
  if (changed.length > 0)
    fail(
      "untrusted-config-change",
      "the candidate changes trusted configuration; the owner merges such a change outside this initiative",
      { sections: changed },
    );
  return candidate;
}

// --- initiatives ------------------------------------------------------------------------

export interface Initiative {
  /** `TICKET` or `TICKET.phase`. */
  id: string;
  ticket: string;
  phase: string | null;
  branch: string;
}

const PHASE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function parseInitiative(id: string, config: ComforgeConfig): Initiative {
  const dot = id.indexOf(".");
  const ticket = dot < 0 ? id : id.slice(0, dot);
  const phase = dot < 0 ? null : id.slice(dot + 1);
  if (!new RegExp(config.tickets.pattern).test(ticket) || ticket.length > 80)
    fail("usage", `${ticket} is not a ticket id (${config.tickets.pattern})`, { ticket });
  if (phase !== null && !PHASE.test(phase))
    fail("usage", `${phase} is not a phase name ([a-z0-9-], at most 32)`, { phase });
  const branch = `${config.tickets.branchPrefix}${ticket.toLowerCase()}${phase ? `.${phase}` : ""}`;
  return { id, ticket, phase, branch };
}

/** The initiative a branch belongs to, or null for any other branch. */
export function initiativeFromBranch(branch: string, config: ComforgeConfig): Initiative | null {
  if (!branch.startsWith(config.tickets.branchPrefix)) return null;
  const rest = branch.slice(config.tickets.branchPrefix.length);
  const dot = rest.indexOf(".");
  const ticket = (dot < 0 ? rest : rest.slice(0, dot)).toUpperCase();
  const phase = dot < 0 ? null : rest.slice(dot + 1);
  try {
    const parsed = parseInitiative(phase ? `${ticket}.${phase}` : ticket, config);
    return parsed.branch === branch ? parsed : null;
  } catch {
    return null;
  }
}

export function checkoutParent(config: ComforgeConfig, root: string): string {
  return path.resolve(root, config.checkout.parent ?? `../${path.basename(root)}-agents`);
}

export const checkoutDir = (config: ComforgeConfig, root: string, initiative: Initiative) =>
  path.join(checkoutParent(config, root), initiative.id.toLowerCase());

/** Fetches `<remote>/<baseBranch>` into the primary and returns its commit. */
export function fetchBase(rt: Runtime, root: string, config: ComforgeConfig): string {
  const { remote, baseBranch } = config.repository;
  // Git takes a name that is no remote for a path, and a commit can bring a repository along.
  if (!gitRun(rt, root, ["remote"]).stdout.split("\n").includes(remote))
    fail(
      "untrusted-config-change",
      `${CONFIG_FILE} names ${remote} as the remote, and this clone has none of that name`,
      {
        reason: "REMOTE_UNKNOWN",
        action: `the owner corrects repository.remote, or adds that remote: git remote add ${remote} <url>`,
      },
    );
  const fetched = gitRun(rt, root, [
    "fetch",
    "--quiet",
    remote,
    `+refs/heads/${baseBranch}:refs/remotes/${remote}/${baseBranch}`,
  ]);
  if (fetched.status !== 0 && /couldn't find remote ref/i.test(fetched.stderr))
    // An empty repository, or a base branch not pushed yet: the first run of every adoption.
    fail(
      "config-missing",
      `${remote}/${baseBranch} does not exist yet, so there is no trusted configuration: commit ${CONFIG_FILE} and push it to ${baseBranch} (a one-time base-branch commit the owner approves), then rerun`,
      {
        bootstrap: [
          "comforge init --governed (review the plan), then comforge init --governed --write",
          `git add ${CONFIG_FILE} && git commit -m "chore: configure comforge"`,
          `git push ${remote} HEAD:${baseBranch} (or merge it there through your normal review)`,
          "comforge doctor (lifecycle.ready must be true)",
        ],
      },
    );
  if (fetched.status !== 0)
    fail("git-failed", `git fetch failed: ${fetched.stderr.trim().slice(0, 300)}`, {
      args: [
        "fetch",
        "--quiet",
        remote,
        `+refs/heads/${baseBranch}:refs/remotes/${remote}/${baseBranch}`,
      ],
      status: fetched.status,
    });
  return git(rt, root, ["rev-parse", "--verify", `refs/remotes/${remote}/${baseBranch}^{commit}`]);
}

/**
 * The trusted base and its configuration. The working configuration only names where the base
 * is (remote and branch); the configuration committed there must name the same place, so an edit
 * of the working file cannot point the CLI at another branch's policy (review authors, readable
 * artifacts, capabilities). Every command that reads trusted policy goes through here.
 */
export function trustedBase(
  rt: Runtime,
  root: string,
  working: ComforgeConfig,
): { base: string; config: ComforgeConfig; digest: string } {
  const base = fetchBase(rt, root, working);
  const { config, digest } = trustedConfigAt(rt, root, base);
  requireOneBase(rt, root, config);
  if (
    config.repository.remote !== working.repository.remote ||
    config.repository.baseBranch !== working.repository.baseBranch
  )
    fail(
      "untrusted-config-change",
      "the working configuration names another remote or base branch than the base revision's",
      { base: { remote: config.repository.remote, branch: config.repository.baseBranch } },
    );
  return { base, config, digest };
}

/** The owner's own word, in the clone's Git configuration, which no commit can set. */
export const CONFIRMED_BASE_KEY = "comforge.confirmedBase";

/**
 * Where the trusted base comes from, as last fetched. The base branch's own configuration always agrees
 * with itself, so anybody who can push a branch could make one a base; the remote's default branch is
 * what only the owner's review changes.
 *
 * default-branch: it names this base. confirmed: it names another, and the owner confirmed this one in
 * the clone. differs: it names another, or has no configuration, and nobody did. unknown: the clone does not
 * know the remote's default branch. Another remote whose default branch is known counts as well: a
 * configuration cannot step aside by naming a second one.
 */
export type BaseSource = "default-branch" | "confirmed" | "differs" | "unknown";
export function baseSource(
  rt: Runtime,
  root: string,
  named: { remote: string; baseBranch: string },
): { source: BaseSource; base: string; defaultBranchNames: string | null } {
  const base = `${named.remote}/${named.baseBranch}`;
  const remotes = gitRun(rt, root, ["remote"]).stdout.split("\n").filter(Boolean);
  const heads = [named.remote, ...remotes.filter((x) => x !== named.remote)]
    .map((x) => gitRun(rt, root, ["symbolic-ref", "--quiet", `refs/remotes/${x}/HEAD`]))
    .flatMap((r) => (r.status === 0 && r.stdout.trim() ? [r.stdout.trim()] : []));
  const head = heads[0];
  if (!head) return { source: "unknown", base, defaultBranchNames: null };
  const defaultBranch = head.replace(/^refs\/remotes\//, "");
  const r = gitRun(rt, root, ["show", `${head}:${CONFIG_FILE}`]);
  let other = `${defaultBranch} (no valid ${CONFIG_FILE} there)`;
  try {
    const own = r.status === 0 ? parseConfig(r.stdout, CONFIG_FILE).repository : null;
    if (own) other = `${own.remote}/${own.baseBranch}`;
  } catch {}
  // Not merged there yet: the default branch itself as the base is what setting up looks like.
  if (other === base || (r.status !== 0 && defaultBranch === base))
    return { source: "default-branch", base, defaultBranchNames: base };
  const said = gitRun(rt, root, ["config", "--local", "--get-all", CONFIRMED_BASE_KEY]);
  const confirmed = said.status === 0 && said.stdout.split("\n").includes(base);
  return { source: confirmed ? "confirmed" : "differs", base, defaultBranchNames: other };
}

/** Asked once for a clone that does not know it: which branch is the remote's default one, and its commit. */
function learnDefaultBranch(rt: Runtime, root: string, remote: string): void {
  const asked = gitRun(rt, root, ["ls-remote", "--symref", remote, "HEAD"]);
  const branch = /^ref: refs\/heads\/([A-Za-z0-9._/-]+)\s+HEAD$/m.exec(asked.stdout)?.[1];
  if (asked.status !== 0 || !branch) return;
  const ref = `refs/remotes/${remote}/${branch}`;
  if (gitRun(rt, root, ["fetch", "--quiet", remote, `+refs/heads/${branch}:${ref}`]).status === 0)
    gitRun(rt, root, ["symbolic-ref", `refs/remotes/${remote}/HEAD`, ref]);
}

/**
 * Nothing trusts a base that is in question: no governed work starts on it, and no credential goes where it
 * says. Work that already started keeps the base it was started from (`loadInitiative`).
 */
function requireOneBase(rt: Runtime, root: string, trusted: ComforgeConfig): void {
  let found = baseSource(rt, root, trusted.repository);
  if (found.source === "unknown") {
    learnDefaultBranch(rt, root, trusted.repository.remote);
    found = baseSource(rt, root, trusted.repository);
  }
  const { source, base, defaultBranchNames } = found;
  if (source !== "differs") return;
  fail(
    "untrusted-config-change",
    `two branches are named as the trusted base: ${base} by this checkout, ${defaultBranchNames} by the remote's default branch`,
    {
      reason: "BASE_AMBIGUOUS",
      bases: { checkout: base, defaultBranch: defaultBranchNames },
      action: `the owner decides: git config --local --add ${CONFIRMED_BASE_KEY} ${base} confirms it in this clone (a release branch with a base of its own); otherwise make the two agree on the default branch`,
    },
  );
}

export const repositorySlug = (config: ComforgeConfig) =>
  `${config.repository.owner}/${config.repository.name}`;
