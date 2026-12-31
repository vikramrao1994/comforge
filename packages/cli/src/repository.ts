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
  const ask = (...what: string[]) => {
    const r = gitRun(rt, cwd, ["rev-parse", ...what]);
    if (r.status !== 0) fail("usage", `${cwd} is not inside a Git repository`, { cwd });
    return r.stdout.replace(/\r?\n$/, "");
  };
  // One question for all three. More lines than that: a directory's name holds a line break, and each is asked alone.
  const three = ["--show-toplevel", "--git-common-dir", "--absolute-git-dir"];
  const together = ask(...three).split("\n");
  const [root, common, gitDir] = (
    together.length === 3 ? together : three.map((what) => ask(what))
  ) as [string, string, string];
  const commonDir = path.resolve(cwd, common);
  if (!isOwnRoot(root, cwd, gitDir))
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
      {
        revision,
        action:
          "comforge doctor says where the setup stands; the configuration has to be merged to the base branch",
      },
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
  // Before the first word with the remote: an address from a commit would already be the wrong one.
  const included = addressInTree(rt, root);
  if (included)
    fail(
      "untrusted-config-change",
      `${included}, a file of the working tree, says where a remote is; a commit could change that`,
      {
        reason: "REMOTE_IN_TREE",
        action:
          "move remote and url settings out of the included file: git config --local --get-regexp include",
      },
    );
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
  if (fetched.status !== 0 && /couldn't find remote ref/i.test(fetched.stderr)) {
    // Not a first adoption but a renamed branch: pushing the old name again would only bring it back.
    const known = learnDefaultBranch(rt, root) ? baseSource(rt, root, config.repository) : null;
    if (
      known &&
      known.defaultBranchNames !== null &&
      !known.defaultBranchNames.includes("(no valid")
    )
      fail(
        "untrusted-config-change",
        `${remote} has no branch ${baseBranch}; its default branch names ${known.defaultBranchNames} as the trusted base`,
        {
          reason: "BASE_AMBIGUOUS",
          bases: { checkout: known.base, defaultBranch: known.defaultBranchNames },
          action: "switch to a checkout of that branch, or bring its configuration into this one",
        },
      );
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
  }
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
  requireOneBase(rt, root, config, working);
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

/** The bases that the owner confirmed in this clone. */
function confirmedBases(rt: Runtime, root: string): string[] {
  const said = gitRun(rt, root, ["config", "--local", "--get-all", CONFIRMED_BASE_KEY]);
  return said.status === 0 ? said.stdout.split("\n").filter(Boolean) : [];
}

/**
 * The remote whose default branch can vouch for a base: the one this clone came from. Anybody can offer a
 * second remote (a fork), and it always vouches for itself. Null where several are there and none is
 * `origin`: then only the owner's word counts.
 */
function homeRemote(rt: Runtime, root: string): string | null {
  const remotes = gitRun(rt, root, ["remote"]).stdout.split("\n").filter(Boolean);
  return remotes.includes("origin")
    ? "origin"
    : remotes.length === 1
      ? (remotes[0] as string)
      : null;
}

/**
 * Where the trusted base comes from, as last fetched. The base branch's own configuration always agrees
 * with itself, so anybody who can push a branch could make one a base; the default branch of the clone's
 * home remote is what only the owner's review changes.
 *
 * default-branch: it names this base. confirmed: the owner confirmed this base in the clone. differs: it names
 * another, or has no valid configuration. unknown: which branch it is, is not known here.
 */
export type BaseSource = "default-branch" | "confirmed" | "differs" | "unknown";
export function baseSource(
  rt: Runtime,
  root: string,
  named: { remote: string; baseBranch: string },
): { source: BaseSource; base: string; defaultBranchNames: string | null } {
  const base = `${named.remote}/${named.baseBranch}`;
  const confirmed = confirmedBases(rt, root).includes(base);
  const home = homeRemote(rt, root);
  const head = home
    ? gitRun(rt, root, ["symbolic-ref", "--quiet", `refs/remotes/${home}/HEAD`]).stdout.trim()
    : "";
  const at = head && gitRun(rt, root, ["rev-parse", "--verify", "--quiet", `${head}^{commit}`]);
  if (!head || !at || at.status !== 0)
    return { source: confirmed ? "confirmed" : "unknown", base, defaultBranchNames: null };
  const defaultBranch = head.slice("refs/remotes/".length);
  const r = gitRun(rt, root, ["show", `${head}:${CONFIG_FILE}`]);
  let other = `${defaultBranch} (no valid ${CONFIG_FILE} there)`;
  try {
    const own = r.status === 0 ? parseConfig(r.stdout, CONFIG_FILE).repository : null;
    if (own) other = `${own.remote}/${own.baseBranch}`;
  } catch {}
  // Not merged there yet: the default branch itself as the base is what setting up looks like.
  if (other === base || (r.status !== 0 && defaultBranch === base))
    return { source: "default-branch", base, defaultBranchNames: base };
  return { source: confirmed ? "confirmed" : "differs", base, defaultBranchNames: other };
}

/**
 * Asks the home remote which branch is its default one now, and fetches it. What the clone remembers is not
 * enough: the owner can have renamed the branch, and anybody who pushes can make one of the old name. The
 * answer is written where Git itself keeps it, and returned as the ref here. Null: there was no answer.
 * `fetched`: a ref that this command fetched just now, and does not fetch twice.
 */
function learnDefaultBranch(rt: Runtime, root: string, fetched?: string): string | null {
  const home = homeRemote(rt, root);
  if (!home) return null;
  const asked = gitRun(rt, root, ["ls-remote", "--symref", home, "HEAD"]);
  const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(asked.stdout)?.[1];
  if (asked.status !== 0 || !branch) return null;
  const ref = `refs/remotes/${home}/${branch}`;
  const here =
    ref === fetched ||
    gitRun(rt, root, ["fetch", "--quiet", home, `+refs/heads/${branch}:${ref}`]).status === 0;
  return here && gitRun(rt, root, ["symbolic-ref", `refs/remotes/${home}/HEAD`, ref]).status === 0
    ? ref
    : null;
}

/** Where a remote is, said by a file of the working tree: a commit could say it, through an include. */
function addressInTree(rt: Runtime, root: string): string | null {
  const r = gitRun(rt, root, [
    "config",
    "--show-origin",
    "--includes",
    "-z",
    "--get-regexp",
    "^(remote|url)\\.",
  ]);
  if (r.status !== 0) return null;
  const dot = path.join(root, ".git");
  const gitDir = realpathSync(
    statSync(dot).isDirectory()
      ? dot
      : path.resolve(root, gitRun(rt, root, ["rev-parse", "--git-common-dir"]).stdout.trim()),
  );
  const fields = r.stdout.split("\0");
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const file = /^file:(.*)$/s.exec(fields[i] as string)?.[1];
    if (!file) continue;
    let at = path.resolve(root, file);
    try {
      at = realpathSync(at);
    } catch {}
    const inside = (dir: string) => at.startsWith(dir + path.sep);
    if (inside(realpathSync(root)) && !inside(gitDir)) return path.relative(realpathSync(root), at);
  }
  return null;
}

/**
 * Nothing trusts a base that is in question or that nobody vouches for: no governed work starts on it, and
 * no credential goes where it says. Work that already started keeps its base (`loadInitiative`).
 */
function requireOneBase(
  rt: Runtime,
  root: string,
  trusted: ComforgeConfig,
  working: ComforgeConfig,
): void {
  const confirm = (base: string) => `git config --local --add ${CONFIRMED_BASE_KEY} ${base}`;
  // The owner's word in this clone needs no remote; everything else is asked for now.
  const nameOf = (c: ComforgeConfig) => `${c.repository.remote}/${c.repository.baseBranch}`;
  if (confirmedBases(rt, root).includes(nameOf(trusted))) return;
  const fetched = `refs/remotes/${nameOf(working)}`;
  const answered = learnDefaultBranch(rt, root, fetched);
  // The usual case: the default branch is the base that was just read, and its configuration names itself.
  if (answered === fetched && nameOf(trusted) === nameOf(working)) return;
  const { source, base, defaultBranchNames } = baseSource(rt, root, trusted.repository);
  if (source === "confirmed" || (answered && source === "default-branch")) return;
  if (!answered || source === "unknown") {
    const home = homeRemote(rt, root);
    fail(
      "untrusted-config-change",
      home
        ? `nothing vouches for ${base} as the trusted base: ${home} did not say which branch is its default one`
        : `nothing vouches for ${base} as the trusted base: this clone has several remotes, and none is called origin`,
      {
        reason: "BASE_UNKNOWN",
        bases: { checkout: base, defaultBranch: null },
        action: home
          ? `try again where ${home} can be reached; or the owner confirms this base in this clone: ${confirm(base)}`
          : `the owner confirms this base in this clone: ${confirm(base)}`,
      },
    );
  }
  fail(
    "untrusted-config-change",
    `two branches are named as the trusted base: ${base} by this checkout, ${defaultBranchNames} by the remote's default branch`,
    {
      reason: "BASE_AMBIGUOUS",
      bases: { checkout: base, defaultBranch: defaultBranchNames },
      action: `the owner decides: ${confirm(base)} confirms it in this clone (a release branch with a base of its own); otherwise make the two agree on the default branch, or switch to a checkout of it`,
    },
  );
}

/**
 * For a server that has no working configuration to start from. First a base that the owner confirmed in
 * this clone: the one the checkout's commit names, or the only one. Then the one that the home remote's
 * default branch names. Either has to name itself. Null: nothing vouches. `ask`: the remote is asked for its
 * default branch now, as before anything that uses a credential; without an answer nothing vouches.
 */
export function establishedBase(
  rt: Runtime,
  root: string,
  options: { ask?: boolean } = {},
): { config: ComforgeConfig; ref: string } | null {
  if (options.ask && addressInTree(rt, root)) return null;
  const read = (at: string): ComforgeConfig | null => {
    const r = gitRun(rt, root, ["show", `${at}:${CONFIG_FILE}`]);
    return r.status === 0 ? parseConfig(r.stdout, CONFIG_FILE) : null;
  };
  const nameOf = (c: ComforgeConfig) => `${c.repository.remote}/${c.repository.baseBranch}`;
  const itself = (base: string) => {
    const ref = `refs/remotes/${base}`;
    const config = read(ref);
    return config && nameOf(config) === base ? { config: establish(config), ref } : null;
  };
  const confirmed = confirmedBases(rt, root);
  if (confirmed.length > 0) {
    let here: string | null = null;
    try {
      const own = read("HEAD");
      here = own && nameOf(own);
    } catch {}
    const chosen =
      here && confirmed.includes(here) ? here : confirmed.length === 1 ? confirmed[0] : null;
    const found = chosen ? itself(chosen) : null;
    // A checkout of another base than the confirmed one is judged by the default branch below.
    if (found && (here === null || here === chosen)) return found;
  }
  if (options.ask && !learnDefaultBranch(rt, root)) return null;
  const home = homeRemote(rt, root);
  // Only where Git itself points to another branch: a branch that is called HEAD says nothing.
  const head = home
    ? gitRun(rt, root, ["symbolic-ref", "--quiet", `refs/remotes/${home}/HEAD`]).stdout.trim()
    : "";
  const first = head ? read(head) : null;
  if (!first) return null;
  const { remote, baseBranch } = first.repository;
  if (options.ask && remote === home && head !== `refs/remotes/${home}/${baseBranch}`)
    gitRun(rt, root, [
      "fetch",
      "--quiet",
      remote,
      `+refs/heads/${baseBranch}:refs/remotes/${remote}/${baseBranch}`,
    ]);
  if (head === `refs/remotes/${nameOf(first)}`) return { config: establish(first), ref: head };
  // On its way to the base branch the first time: the default branch's own copy counts until it is there.
  return (
    itself(nameOf(first)) ??
    (read(`refs/remotes/${nameOf(first)}`) === null
      ? { config: establish(first), ref: head }
      : null)
  );
}
/**
 * What a clone that does not know its remote's default branch can still read here: `main` of its remote, if
 * that names itself. A guess, good for documents and local state. It is not established: no credential and
 * no authority follows from it. Where the default branch is known, that decides: asked after
 * `establishedBase` had no answer, another command can have learned it in between.
 */
export function assumedBase(rt: Runtime, root: string): ComforgeConfig | null {
  const home = homeRemote(rt, root);
  if (!home) return null;
  if (gitRun(rt, root, ["symbolic-ref", "--quiet", `refs/remotes/${home}/HEAD`]).status === 0)
    return establishedBase(rt, root)?.config ?? null;
  const r = gitRun(rt, root, ["show", `refs/remotes/${home}/main:${CONFIG_FILE}`]);
  const config = r.status === 0 ? parseConfig(r.stdout, CONFIG_FILE) : null;
  return config?.repository.remote === home && config.repository.baseBranch === "main"
    ? config
    : null;
}
/** What the owner confirmed and the default branch, carried into a checkout made from this clone. */
export function carryBase(rt: Runtime, from: string, to: string, remote: string): void {
  // `git clone` of a clone takes the branch that is checked out there for the default one: never that.
  gitRun(rt, to, ["symbolic-ref", "--delete", `refs/remotes/${remote}/HEAD`]);
  const head = gitRun(rt, from, [
    "symbolic-ref",
    "--quiet",
    `refs/remotes/${remote}/HEAD`,
  ]).stdout.trim();
  if (head) {
    const commit = gitRun(rt, from, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${head}^{commit}`,
    ]).stdout.trim();
    // The commit is there where the primary's objects were cloned; otherwise the remote is asked later.
    if (commit && gitRun(rt, to, ["cat-file", "-e", `${commit}^{commit}`]).status === 0) {
      gitRun(rt, to, ["update-ref", head, commit]);
      gitRun(rt, to, ["symbolic-ref", `refs/remotes/${remote}/HEAD`, head]);
    }
  }
  for (const base of confirmedBases(rt, from))
    gitRun(rt, to, ["config", "--local", "--add", CONFIRMED_BASE_KEY, base]);
}

export const repositorySlug = (config: ComforgeConfig) =>
  `${config.repository.owner}/${config.repository.name}`;
