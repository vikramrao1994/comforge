import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createFileLedger } from "@comforge/ledger/file";
import { openContext } from "../src/context.ts";
import { createLifecycleServices } from "../src/services.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// R8: cleanup proves the merge reached the base, removes only an isolated, fully published
// clone, and runs its configured steps once each, resumably.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-001";

const SECURITY = {
  credentials: { source: "env", variable: "ACME_TOKEN" },
  authorization: { mode: "operator" },
  capabilities: ["pulls:create", "pulls:update", "issues:comment", "branches:delete"],
};

/** Started and published, not merged. */
async function published(w: World) {
  const issue = w.specIssue(TICKET);
  const { checkout } = (await w.cli(["start", TICKET, "--issue", String(issue)])).json;
  w.commitFile(checkout, "a.txt", "a\n", `feat: a\n\nTicket: ${TICKET}`);
  await w.cli(["verify", TICKET]);
  const pr = (await w.cli(["publish", TICKET, "--title", "A", "--execute"])).json.pullRequest
    .number as number;
  return { checkout, pr, head: w.sh(checkout, "git", "rev-parse", "HEAD") };
}

/** GitHub merges `pr` with `head` as its head (by fast-forward unless `onBase` is false). */
function markMerged(w: World, pr: number, head: string, onBase = true) {
  const pull = w.gh.pulls.get(pr);
  if (pull) {
    Object.assign(pull, { state: "closed", merged: true, merged_at: "2026-01-02T00:00:00Z" });
    pull.head.sha = head;
  }
  if (onBase) w.sh(w.remote, "git", "update-ref", "refs/heads/main", head);
}

/** Started, published and merged (by fast-forward unless `onBase` is false). */
async function merged(w: World, onBase = true) {
  const p = await published(w);
  markMerged(w, p.pr, p.head, onBase);
  return p;
}

const BRANCH = "agent/demo-001";

/** A clone of the remote on the initiative branch: where GitHub's "Update branch" acts. */
function github(w: World): string {
  const dir = path.join(w.root, "github");
  if (!existsSync(dir)) w.sh(w.root, "git", "clone", "--quiet", w.remote, dir);
  w.sh(dir, "git", "fetch", "--quiet", "origin");
  w.sh(dir, "git", "switch", "--quiet", "-C", BRANCH, `origin/${BRANCH}`);
  return dir;
}

/** GitHub's "Create a merge commit": the pull request merged at `head` with a merge commit. */
function mergeCommitted(w: World, pr: number, head: string): string {
  markMerged(w, pr, head, false);
  const dir = github(w);
  w.sh(dir, "git", "switch", "--quiet", "-C", "main", "origin/main");
  w.sh(dir, "git", "merge", "--quiet", "--no-ff", "--no-edit", head);
  w.sh(dir, "git", "push", "--quiet", "origin", "main");
  const sha = w.sh(dir, "git", "rev-parse", "HEAD");
  Object.assign(w.gh.pulls.get(pr) ?? {}, { merge_commit_sha: sha });
  return sha;
}

/** A commit lands on the base branch. */
function advanceBase(w: World, file: string, content = `${file}\n`): string {
  const dir = github(w);
  w.sh(dir, "git", "switch", "--quiet", "-C", "main", "origin/main");
  const sha = w.commitFile(dir, file, content, `chore: ${file} on main`);
  w.sh(dir, "git", "push", "--quiet", "origin", "main");
  return sha;
}

/**
 * "Update branch": merges `from` (the base by default) into the pull request's branch and pushes
 * the merge. `amend` changes the merge's content (or resolves its conflict) before the commit.
 */
function updateBranch(w: World, options: { from?: string; amend?: (dir: string) => void } = {}) {
  const dir = github(w);
  const from = options.from ?? "origin/main";
  spawnSync("git", ["merge", "--quiet", "--no-ff", "--no-commit", from], { cwd: dir, env: w.env });
  options.amend?.(dir);
  w.sh(dir, "git", "add", "-A");
  w.sh(dir, "git", "commit", "--quiet", "--no-edit", "-m", `Merge ${from} into ${BRANCH}`);
  w.sh(dir, "git", "push", "--quiet", "origin", `HEAD:${BRANCH}`);
  return w.sh(dir, "git", "rev-parse", "HEAD");
}

const remoteBranch = (w: World) =>
  w.sh(w.remote, "git", "for-each-ref", "--format=%(objectname)", "refs/heads/agent/demo-001");
const cleanup = (w: World, ...extra: string[]) =>
  w.cli(["cleanup", TICKET, "--allow-missing-completion", ...extra]);

describe("R8: proofs before anything is removed", () => {
  test("a merge that has not reached the base is refused", async () => {
    world = createWorld();
    const { checkout } = await merged(world, false);
    const r = await cleanup(world, "--execute");
    expect([r.code, r.json.error]).toEqual([1, "stale"]);
    expect(existsSync(checkout)).toBe(true);
  });

  test("a squash merge is proven by its merge commit on the base", async () => {
    world = createWorld();
    const { pr } = await merged(world, false);
    world.sh(world.primary, "git", "pull", "--quiet", "--ff-only");
    const squash = world.commitFile(world.primary, "a.txt", "a\n", "feat: a (squashed)");
    world.sh(world.primary, "git", "push", "--quiet", "origin", "main");
    const pull = world.gh.pulls.get(pr) as unknown as Record<string, unknown>;
    pull.merge_commit_sha = squash;
    expect((await cleanup(world, "--execute")).code).toBe(0);
  });

  test("dirty, stashed, unpublished, foreign or unresolved: refused, nothing removed", async () => {
    world = createWorld();
    const { checkout } = await merged(world);
    writeFileSync(path.join(checkout, "scratch.txt"), "x\n");
    expect((await cleanup(world, "--execute")).json.error).toBe("dirty-checkout");
    world.sh(checkout, "git", "add", "scratch.txt");
    world.sh(checkout, "git", "stash", "--quiet");
    expect((await cleanup(world, "--execute")).json.message).toContain("stashes");
    world.sh(checkout, "git", "stash", "drop", "--quiet");
    world.sh(checkout, "git", "switch", "--quiet", "-c", "side");
    world.commitFile(checkout, "side.txt", "s\n", `feat: side\n\nTicket: ${TICKET}`);
    world.sh(checkout, "git", "switch", "--quiet", "agent/demo-001");
    expect((await cleanup(world, "--execute")).json.message).toContain("unpublished commits");
    world.sh(checkout, "git", "branch", "--quiet", "-D", "side");

    const ctx = openContext(world.rt());
    await ctx.state.update(TICKET, (r) => {
      r.checkout = world.primary;
    });
    expect((await cleanup(world, "--execute")).json.message).toContain(
      "not under the checkout parent",
    );
    await ctx.state.update(TICKET, (r) => {
      r.checkout = checkout;
    });

    const ledger = createFileLedger({
      directory: path.join(world.primary, ".git", "comforge"),
      namespace: "writes",
    });
    await ledger.create({
      schema: "comforge-github-operation/v1",
      operationId: "pending-x",
      version: 1,
      state: "indeterminate",
    } as never);
    await ctx.state.update(TICKET, (r) => {
      r.operations.push("pending-x");
    });
    expect((await cleanup(world, "--execute")).json.error).toBe("ambiguous");
    expect(existsSync(checkout)).toBe(true);
  });
});

describe("R8: configured steps, journalled and resumable", () => {
  test("remote and local branch, primary fast-forward and an after hook, each once", async () => {
    world = createWorld({
      config: baseConfig({
        security: SECURITY,
        cleanup: {
          deleteRemoteBranch: true,
          deleteLocalBranch: true,
          fastForwardPrimary: true,
          after: [{ name: "index", run: ["sh", "-c", "echo indexed > .indexed"] }],
        },
      }),
    });
    const { checkout, head } = await merged(world);
    world.sh(world.primary, "git", "fetch", "--quiet", "origin", "agent/demo-001:agent/demo-001");
    const plan = await cleanup(world);
    expect(plan.json.actions).toEqual([
      `remove ${checkout}`,
      `delete origin/agent/demo-001 at ${head}`,
      "delete the primary's agent/demo-001",
      "fast-forward the primary's main",
      "run index in the primary",
      "mark the initiative cleaned",
    ]);
    const r = await cleanup(world, "--execute");
    expect(r.code).toBe(0);
    expect(r.json.authorization).toMatchObject({ mode: "operator" });
    expect(existsSync(checkout)).toBe(false);
    expect(remoteBranch(world)).toBe("");
    expect(world.sh(world.primary, "git", "branch", "--list", "agent/demo-001")).toBe("");
    expect(world.sh(world.primary, "git", "rev-parse", "HEAD")).toBe(head);
    expect(existsSync(path.join(world.primary, ".indexed"))).toBe(true);
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(Object.keys(record?.cleanup?.steps ?? {})).toEqual([
      "remove-checkout",
      "delete-remote-branch",
      "delete-local-branch",
      "fast-forward-primary",
      "after:index",
      "mark-cleaned",
    ]);
    expect(record?.cleanedAt).not.toBeNull();
  });

  test("a moved remote branch is never deleted; the cleanup stops and resumes where it stopped", async () => {
    world = createWorld({
      config: baseConfig({ security: SECURITY, cleanup: { deleteRemoteBranch: true } }),
    });
    const { checkout, head } = await merged(world);
    // Someone pushed to the branch after the merge.
    const other = path.join(world.root, "other");
    world.sh(
      world.root,
      "git",
      "clone",
      "--quiet",
      "--branch",
      "agent/demo-001",
      world.remote,
      other,
    );
    const moved = world.commitFile(other, "late.txt", "late\n", "late");
    world.sh(other, "git", "push", "--quiet", "origin", "HEAD:agent/demo-001");
    const r = await cleanup(world, "--execute");
    expect([r.code, r.json.failedStep]).toEqual([4, "delete-remote-branch"]);
    expect(existsSync(checkout)).toBe(false);
    expect(remoteBranch(world)).toBe(moved);
    // Put back where it was published: the rerun does only the remaining steps.
    world.sh(world.remote, "git", "update-ref", "refs/heads/agent/demo-001", head);
    const resumed = await cleanup(world, "--execute");
    expect(resumed.code).toBe(0);
    expect(resumed.json.steps.map((s: { step: string }) => s.step)).toEqual([
      "delete-remote-branch",
      "mark-cleaned",
    ]);
    expect(remoteBranch(world)).toBe("");
  });

  test("deleting the remote branch needs the branches:delete capability", async () => {
    world = createWorld({ config: baseConfig({ cleanup: { deleteRemoteBranch: true } }) });
    await merged(world);
    expect((await cleanup(world)).json.error).toBe("config-invalid");
  });
});

describe("R8: a pull request brought up to date with its base before the merge", () => {
  const refused = async (w: World, checkout: string, message: string) => {
    const r = await cleanup(w, "--execute");
    expect([r.code, r.json.error]).toEqual([1, "stale"]);
    expect(r.json.message).toContain(message);
    expect(existsSync(checkout)).toBe(true);
    return r;
  };

  test("an Update-branch merge, then the merge: cleaned up, and the base update is named", async () => {
    world = createWorld({
      config: baseConfig({
        security: SECURITY,
        cleanup: { deleteRemoteBranch: true, deleteLocalBranch: true },
      }),
    });
    const { checkout, pr, head } = await published(world);
    const base = advanceBase(world, "b.txt");
    const update = updateBranch(world);
    mergeCommitted(world, pr, update);
    world.sh(world.primary, "git", "fetch", "--quiet", "origin", `${BRANCH}:${BRANCH}`);
    const accepted = { published: head, merged: update, baseUpdates: [{ commit: update, base }] };
    const plan = await cleanup(world);
    expect(plan.json.accepted).toEqual(accepted);
    expect(plan.json.actions).toContain(`delete origin/${BRANCH} at ${update}`);
    const r = await cleanup(world, "--execute");
    expect(r.code).toBe(0);
    expect(r.json.accepted).toEqual(accepted);
    expect(existsSync(checkout)).toBe(false);
    expect(remoteBranch(world)).toBe("");
    expect(world.sh(world.primary, "git", "branch", "--list", BRANCH)).toBe("");
  });

  test("two successive base updates are both accepted, oldest first", async () => {
    world = createWorld();
    const { checkout, pr } = await published(world);
    const first = advanceBase(world, "b.txt");
    const one = updateBranch(world);
    const second = advanceBase(world, "c.txt");
    const two = updateBranch(world);
    mergeCommitted(world, pr, two);
    const r = await cleanup(world, "--execute");
    expect(r.code).toBe(0);
    expect(r.json.accepted.baseUpdates).toEqual([
      { commit: one, base: first },
      { commit: two, base: second },
    ]);
    expect(existsSync(checkout)).toBe(false);
  });

  test("a base-update merge that adds a change is refused", async () => {
    world = createWorld();
    const { checkout, pr } = await published(world);
    advanceBase(world, "b.txt");
    const update = updateBranch(world, {
      amend: (dir) => writeFileSync(path.join(dir, "extra.txt"), "never published\n"),
    });
    mergeCommitted(world, pr, update);
    await refused(world, checkout, "is not the clean merge of its parents");
  });

  test("a base-update merge that resolves a conflict is refused", async () => {
    world = createWorld();
    const { checkout, pr } = await published(world);
    advanceBase(world, "a.txt", "the base's a\n");
    const update = updateBranch(world, {
      amend: (dir) => writeFileSync(path.join(dir, "a.txt"), "resolved\n"),
    });
    mergeCommitted(world, pr, update);
    await refused(world, checkout, "resolves a merge conflict");
  });

  test("a merge of a branch that is not the base is refused", async () => {
    world = createWorld();
    const { checkout, pr } = await published(world);
    const dir = github(world);
    world.sh(dir, "git", "switch", "--quiet", "-C", "side", "origin/main");
    world.commitFile(dir, "side.txt", "side\n", "side");
    world.sh(dir, "git", "push", "--quiet", "origin", "side");
    const update = updateBranch(world, { from: "origin/side" });
    mergeCommitted(world, pr, update);
    await refused(world, checkout, "not on main");
  });

  test("a non-merge commit after the published head is refused", async () => {
    world = createWorld();
    const { checkout, pr } = await published(world);
    const dir = github(world);
    const late = world.commitFile(dir, "late.txt", "late\n", "late");
    world.sh(dir, "git", "push", "--quiet", "origin", `HEAD:${BRANCH}`);
    mergeCommitted(world, pr, late);
    await refused(world, checkout, "is not a merge of the base branch");
  });

  test("an updated head without a merge commit on the base is refused", async () => {
    world = createWorld();
    const { checkout, pr } = await published(world);
    advanceBase(world, "b.txt");
    const update = updateBranch(world);
    markMerged(world, pr, update);
    await refused(world, checkout, "no merge commit");
  });

  test("the exact published head is unchanged: nothing is named as accepted", async () => {
    world = createWorld();
    await merged(world);
    const r = await cleanup(world, "--execute");
    expect(r.code).toBe(0);
    expect(r.json.accepted).toBeUndefined();
  });
});

describe("issue #175: an embedder bounds the cleanup it runs (service options)", () => {
  test("a pending step outside allowSteps is refused before anything is removed", async () => {
    world = createWorld();
    const { checkout, pr } = await merged(world);
    const services = createLifecycleServices({ runtime: world.rt() });
    const r = await services.cleanup({
      target: String(pr),
      execute: true,
      allowMissingCompletion: true,
      allowSteps: ["mark-cleaned"],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("policy-denied");
    expect(existsSync(checkout)).toBe(true);
  });

  test("a pull request of another initiative than the expected one is refused first", async () => {
    world = createWorld();
    const { checkout, pr } = await merged(world);
    const services = createLifecycleServices({ runtime: world.rt() });
    const r = await services.cleanup({
      target: String(pr),
      execute: true,
      allowMissingCompletion: true,
      expectInitiative: "OTHER-9",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("conflict");
    expect(existsSync(checkout)).toBe(true);
    const ok = await services.cleanup({
      target: String(pr),
      execute: true,
      allowMissingCompletion: true,
      expectInitiative: TICKET,
      allowSteps: ["remove-checkout", "delete-local-branch", "mark-cleaned"],
    });
    expect(ok.ok).toBe(true);
    expect(existsSync(checkout)).toBe(false);
  });
});
