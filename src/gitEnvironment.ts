/**
 * Repository-local Git environment.
 *
 * Git exports these variables to hooks and to processes it spawns. They name a
 * specific repository (GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE …), so a child
 * `git` that inherits them operates on THAT repository regardless of its `cwd`.
 * In a linked worktree GIT_DIR is absolute: a test fixture's `git init` /
 * `git config` / `git commit` inside a pre-push hook rewrote the real
 * repository (core.bare=true, a test identity, extra refs).
 *
 * The list is Git's own `local_repo_env` (`git rev-parse --local-env-vars`); a test
 * fails if the installed Git reports a variable missing here. Non-repository configuration (HOME, global config,
 * credentials helpers, PATH) is deliberately preserved.
 *
 * Only for processes that must target a repository of their own choosing
 * (test fixtures, tooling given an explicit root). Never strip it from code that
 * must see the hook's repository state — e.g. staged-change readers in
 * pre-commit, which need the hook's GIT_INDEX_FILE.
 */

export const REPOSITORY_LOCAL_GIT_ENV = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CONFIG",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
  "GIT_OBJECT_DIRECTORY",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_GRAFT_FILE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_REPLACE_REF_BASE",
  "GIT_PREFIX",
  "GIT_SHALLOW_FILE",
  "GIT_COMMON_DIR",
  // Not in local_repo_env, but these also redirect a child git: QUARANTINE_PATH
  // is set during pre-receive, and the KEY_n/VALUE_n pairs belong to CONFIG_COUNT.
  "GIT_QUARANTINE_PATH",
] as const;

function isRepositoryLocal(name: string): boolean {
  return (
    (REPOSITORY_LOCAL_GIT_ENV as readonly string[]).includes(name) ||
    /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(name)
  );
}

/** A copy of `env` without repository-local Git variables, for a child `git` with its own target. */
export function isolatedGitEnv(
  env: Record<string, string | undefined> = process.env,
): NodeJS.ProcessEnv {
  // NODE_ENV is typed as required on ProcessEnv; it is copied like any other variable.
  const copy = {} as NodeJS.ProcessEnv;
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !isRepositoryLocal(name)) copy[name] = value;
  }
  return copy;
}

/** Removes repository-local Git variables from `env` in place; returns the names removed. */
export function stripRepositoryGitEnv(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const removed = Object.keys(env).filter(isRepositoryLocal);
  for (const name of removed) delete env[name];
  return removed;
}
