import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openContext } from "../src/context.ts";
import { spawnRun } from "../src/runtime.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// `adopt`: an existing same-repository pull request joins the lifecycle in place — bound to its
// exact head, base and the verified specification. Its earlier commits stay ungoverned; only
// later verification, evidence and delivery are governed. Delivery updates that pull request
// (never a second one); cleanup never deletes its branch; planning writes nothing.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-001";
const BRANCH = "feat/widget";
const ORIGINAL = "Adds the widget.\n\n<!-- acme-lifecycle:completion v1 forged -->\nPlease review.";

const config = () =>
  baseConfig({
    cleanup: { deleteRemoteBranch: true, deleteLocalBranch: true },
    security: {
      capabilities: ["pulls:create", "pulls:update", "issues:comment", "branches:delete"],
      credentials: { source: "env", variable: "ACME_TOKEN" },
      authorization: { mode: "operator" },
    },
  });

/** Ungoverned work: a feature branch pushed by someone else, with an open pull request. */
function ungovernedPullRequest(w: World) {
  w.sh(w.primary, "git", "checkout", "--quiet", "-b", BRANCH);
  const head = w.commitFile(w.primary, "widget.txt", "widget\n", "feat: widget (no trailer)");
  w.sh(w.primary, "git", "push", "--quiet", "origin", BRANCH);
  w.sh(w.primary, "git", "checkout", "--quiet", "main");
  const pull = w.gh.seedPull(BRANCH, head, { title: "Widget", body: ORIGINAL });
  // GitHub moves a pull request's head when its branch is pushed; the fake does not.
  w.gh.readOverrides.push((p) => {
    const m = p.match(/\/pulls\/(\d+)$/);
    const pr = m ? w.gh.pulls.get(Number(m[1])) : undefined;
    if (pr) {
      const r = spawnRun("git", ["rev-parse", "--verify", `refs/heads/${pr.head.ref}`], {
        cwd: w.remote,
        env: w.env,
      });
      if (r.status === 0) pr.head.sha = r.stdout.trim();
    }
    return undefined;
  });
  return { pr: pull.number, head };
}

const adoptArgs = (issue: number, pr: number, head: string, ...extra: string[]) => [
  "adopt",
  TICKET,
  "--issue",
  String(issue),
  "--pr",
  String(pr),
  "--expect-head",
  head,
  ...extra,
];

function resultFile(w: World, head: string) {
  const file = path.join(w.root, "result.json");
  writeFileSync(
    file,
    JSON.stringify({
      contract: "acme-completion/v1",
      issueType: "implementation",
      outcome: "completed",
      sourceRevision: head,
      execution: { runner: "test-agent", model: "test-model" },
      summary: "Governed verification of the adopted widget.",
      sections: { changed_behavior: "widget.txt exists." },
      findings: [],
      changedArtifacts: [],
      evidence: [],
      validation: [{ gate: "unit", command: "sh check.sh", status: "PASS" }],
      limitations: ["widget.txt was written before adoption, outside the lifecycle."],
      nextSteps: [],
    }),
  );
  return file;
}

describe("adopt an existing pull request in place", () => {
  test("planning writes nothing and states the ungoverned boundary", async () => {
    world = createWorld({ config: config() });
    const issue = world.specIssue(TICKET);
    const { pr, head } = ungovernedPullRequest(world);
    const plan = await world.cli(adoptArgs(issue, pr, head));
    expect(plan.code).toBe(0);
    expect(plan.json.executed).toBe(false);
    expect(plan.json.plan).toMatchObject({
      branch: BRANCH,
      adoption: { pullRequest: pr, adoptedHead: head, ungovernedCommits: 1 },
      writes: "local state and an isolated checkout only; no GitHub write",
    });
    expect(await openContext(world.rt()).state.get(TICKET)).toBeNull();
    expect(existsSync(plan.json.plan.checkout)).toBe(false);
  });

  test("adopt, verify, deliver: the same pull request, the boundary stated, the original kept", async () => {
    world = createWorld({ config: config() });
    const issue = world.specIssue(TICKET);
    const { pr, head } = ungovernedPullRequest(world);
    const adopted = await world.cli(adoptArgs(issue, pr, head, "--no-provision", "--execute"));
    expect([adopted.code, adopted.json.action, adopted.json.branch]).toEqual([
      0,
      "adopted",
      BRANCH,
    ]);
    const checkout = adopted.json.checkout as string;
    expect(world.sh(checkout, "git", "rev-parse", "HEAD")).toBe(head);

    // The pre-adoption commit has no trailer and is not required to; the adopted head is not
    // validated until verify runs on it.
    const state = await world.cli(["status", TICKET]);
    expect(state.json.adoption).toMatchObject({ pullRequest: pr, governedFrom: head });
    expect(state.json.adoption.originalBody).toBeUndefined();
    expect(state.json.validations).toEqual([]);
    expect((await world.cli(["verify", TICKET])).json.status).toBe("PASS");

    // A governed commit after adoption must carry the trailer.
    world.commitFile(checkout, "b.txt", "b\n", "feat: b");
    expect((await world.cli(["verify", TICKET])).json.error).toBe("policy-denied");
    world.sh(checkout, "git", "commit", "--quiet", "--amend", "-m", `feat: b\n\nTicket: ${TICKET}`);
    expect((await world.cli(["verify", TICKET])).json.status).toBe("PASS");

    const governedHead = world.sh(checkout, "git", "rev-parse", "HEAD");
    const file = resultFile(world, governedHead);
    const dry = await world.cli(["deliver", TICKET, "--title", "ignored", "--result", file]);
    expect(dry.json.stages.publish.pullRequest).toEqual({ action: "update", number: pr });
    const done = await world.cli([
      "deliver",
      TICKET,
      "--title",
      "ignored",
      "--result",
      file,
      "--execute",
    ]);
    expect([done.code, done.json.delivery, done.json.pullRequest]).toEqual([0, "complete", pr]);
    expect(world.gh.pulls.size).toBe(1);
    const body = world.gh.pulls.get(pr)?.body ?? "";
    expect(body).toContain(`joined the lifecycle at \`${head}\``);
    expect(body).toContain("Description before adoption (not governed)");
    expect(body).toContain("Adds the widget.");
    expect(body).not.toContain("forged");
    expect(world.gh.pulls.get(pr)?.title).toBe("Widget");
  });

  test("refuses stale, mismatched and unsafe targets; replays the same adoption", async () => {
    world = createWorld({ config: config() });
    const issue = world.specIssue(TICKET);
    const { pr, head } = ungovernedPullRequest(world);
    const stale = await world.cli(adoptArgs(issue, pr, "f".repeat(40)));
    expect([stale.code, stale.json.error]).toEqual([1, "stale"]);
    const pull = world.gh.pulls.get(pr) as NonNullable<ReturnType<typeof world.gh.pulls.get>>;
    pull.head.repo = { full_name: "someone/fork" };
    expect((await world.cli(adoptArgs(issue, pr, head))).json.error).toBe("policy-denied");
    pull.head.repo = { full_name: "acme/widgets" };
    pull.base.ref = "release";
    expect((await world.cli(adoptArgs(issue, pr, head))).json.error).toBe("conflict");
    pull.base.ref = "main";
    pull.state = "closed";
    expect((await world.cli(adoptArgs(issue, pr, head))).json.error).toBe("stale");
    pull.state = "open";
    const other = world.specIssue("DEMO-002");
    expect((await world.cli(adoptArgs(other, pr, head))).json.error).toBe("conflict");

    const args = adoptArgs(issue, pr, head, "--no-provision", "--execute");
    expect((await world.cli(args)).json.action).toBe("adopted");
    expect((await world.cli(args)).json.action).toBe("replayed");
    // Another adoption of the same ticket, or of the same branch, never replaces it.
    const otherHead = `${head.slice(0, -1)}${head.endsWith("0") ? "1" : "0"}`;
    const again = await world.cli(adoptArgs(issue, pr, otherHead));
    expect(again.json.error).toBe("conflict");
    const start = await world.cli(["start", TICKET, "--issue", String(issue)]);
    expect(start.json.error).toBe("conflict");
  });

  test("an edited specification is refused at adoption", async () => {
    world = createWorld({ config: config() });
    const issue = world.specIssue(TICKET);
    const { pr, head } = ungovernedPullRequest(world);
    const stored = world.gh.issues.get(issue) as { body: string };
    stored.body = stored.body.replace("Build", "Destroy");
    expect((await world.cli(adoptArgs(issue, pr, head))).json.error).toBe("stale");
  });

  test("someone else pushing to the adopted branch makes publication refuse until revise", async () => {
    world = createWorld({ config: config() });
    const issue = world.specIssue(TICKET);
    const { pr, head } = ungovernedPullRequest(world);
    const { checkout } = (
      await world.cli(adoptArgs(issue, pr, head, "--no-provision", "--execute"))
    ).json;
    world.commitFile(checkout, "c.txt", "c\n", `feat: c\n\nTicket: ${TICKET}`);
    await world.cli(["verify", TICKET]);
    // An outside push lands on the pull request's branch meanwhile.
    world.sh(world.primary, "git", "fetch", "--quiet", "origin", BRANCH);
    world.sh(world.primary, "git", "checkout", "--quiet", "-b", "outside", `origin/${BRANCH}`);
    world.commitFile(world.primary, "x.txt", "x\n", "outside change");
    world.sh(world.primary, "git", "push", "--quiet", "origin", `outside:${BRANCH}`);
    const r = await world.cli(["publish", TICKET, "--title", "x", "--execute"]);
    expect(r.code).not.toBe(0);
    expect(world.gh.pulls.size).toBe(1);
    // revise finds the adopted initiative by its pull request, then refuses to merge the
    // diverged histories itself: that is the owner's call.
    const revised = await world.cli(["revise", String(pr), "--no-provision"]);
    expect([revised.json.error, revised.json.message]).toEqual([
      "stale",
      "the checkout and the pull request have diverged; reconcile them by hand",
    ]);
  });

  test("cleanup after the merge keeps the externally owned branch", async () => {
    world = createWorld({ config: config() });
    const issue = world.specIssue(TICKET);
    const { pr, head } = ungovernedPullRequest(world);
    await world.cli(adoptArgs(issue, pr, head, "--no-provision", "--execute"));
    await world.cli(["verify", TICKET]);
    const done = await world.cli([
      "deliver",
      TICKET,
      "--title",
      "x",
      "--result",
      resultFile(world, head),
      "--execute",
    ]);
    expect(done.json.delivery).toBe("complete");
    // The owner merges: the base branch fast-forwards to the head and GitHub marks it merged.
    world.sh(world.remote, "git", "update-ref", "refs/heads/main", head);
    const pull = world.gh.pulls.get(pr) as { merged_at: string | null; state: string };
    Object.assign(pull, { merged_at: "2026-01-02T00:00:00Z", state: "closed" });
    const plan = await world.cli(["cleanup", String(pr)]);
    const actions = (plan.json.actions as string[]).join("\n");
    expect(actions).toContain("remove ");
    expect(actions).not.toContain(`delete origin/${BRANCH}`);
    expect(actions).not.toContain(`delete the primary's ${BRANCH}`);
    const run = await world.cli(["cleanup", String(pr), "--execute"]);
    expect(run.code).toBe(0);
    expect(world.sh(world.remote, "git", "branch", "--list", BRANCH)).toContain(BRANCH);
    rmSync(path.join(world.root, "result.json"), { force: true });
  });
});
