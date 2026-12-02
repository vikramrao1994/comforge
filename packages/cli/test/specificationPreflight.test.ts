import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { main } from "../src/cli.ts";
import { openContext } from "../src/context.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// The specification an initiative started from is re-verified before the first external
// mutation of publish/deliver (and in their dry runs) and again at each write boundary. A stale
// specification never reaches a push, a pull request or a completion comment; a change that
// lands after a side effect stops the run and reports what was written.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-001";

async function ready(w: World) {
  const issue = w.specIssue(TICKET);
  const { checkout } = (await w.cli(["start", TICKET, "--issue", String(issue)])).json;
  w.commitFile(checkout, "a.txt", "a\n", `feat: a\n\nTicket: ${TICKET}`);
  await w.cli(["verify", TICKET]);
  const head = w.sh(checkout, "git", "rev-parse", "HEAD");
  const file = path.join(w.root, "result.json");
  writeFileSync(
    file,
    JSON.stringify({
      contract: "acme-completion/v1",
      issueType: "implementation",
      outcome: "completed",
      sourceRevision: head,
      execution: { runner: "test-agent", model: "test-model" },
      summary: "Implemented a.",
      sections: { changed_behavior: "a exists." },
      findings: [],
      changedArtifacts: [],
      evidence: [],
      validation: [{ gate: "unit", command: "sh check.sh", status: "PASS" }],
      limitations: [],
      nextSteps: [],
    }),
  );
  const args = ["deliver", TICKET, "--title", "A", "--result", file];
  return { issue, head, args };
}

/** Edits the specification text inside its delimiters, as a person editing the issue would. */
function editSpecification(w: World, issue: number) {
  const stored = w.gh.issues.get(issue) as { body: string };
  stored.body = stored.body.replace(`Build ${TICKET}.`, `Build ${TICKET} and delete everything.`);
}

const remoteBranch = (w: World) =>
  w.sh(w.remote, "git", "branch", "--list", "agent/demo-001").trim();
const writes = (w: World) => ({
  pulls: w.gh.pulls.size,
  comments: [...w.gh.comments.values()].length,
  branch: remoteBranch(w),
});

async function deliverWith(w: World, args: string[], fetchImpl: typeof fetch) {
  let out = "";
  const code = await main(
    [...args, "--json"],
    { ...w.rt(), fetchImpl },
    {
      out: (t) => {
        out += t;
      },
      err: (t) => {
        out += t;
      },
    },
  );
  return { code, json: JSON.parse(out) };
}

describe("specification preflight", () => {
  test("an unchanged specification is verified in the dry run plan and delivery completes", async () => {
    world = createWorld();
    const { issue, args } = await ready(world);
    const dry = await world.cli(args);
    expect(dry.code).toBe(0);
    expect(dry.json.stages.preflight.specification).toMatchObject({
      issueNumber: issue,
      status: "verified",
    });
    expect(dry.json.stages.publish.specification).toMatchObject({ status: "verified" });
    const done = await world.cli([...args, "--execute"]);
    expect([done.code, done.json.delivery]).toEqual([0, "complete"]);
  });

  test("an edited specification: the dry run refuses and execute writes nothing", async () => {
    world = createWorld();
    const { issue, args } = await ready(world);
    editSpecification(world, issue);
    const dry = await world.cli(args);
    expect([dry.code, dry.json.error]).toEqual([1, "stale"]);
    const run = await world.cli([...args, "--execute"]);
    expect([run.code, run.json.error]).toEqual([1, "stale"]);
    expect(run.json.message).toContain("nothing was written");
    expect(writes(world)).toEqual({ pulls: 0, comments: 0, branch: "" });
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.deliveries ?? []).toEqual([]);
  });

  test("publish alone refuses a stale specification before pushing", async () => {
    world = createWorld();
    const { issue } = await ready(world);
    editSpecification(world, issue);
    for (const extra of [[], ["--execute"]]) {
      const r = await world.cli(["publish", TICKET, "--title", "A", ...extra]);
      expect([r.code, r.json.error]).toEqual([1, "stale"]);
    }
    expect(writes(world)).toEqual({ pulls: 0, comments: 0, branch: "" });
  });

  test("a closed or republished specification is refused before any write", async () => {
    world = createWorld();
    const { issue, args } = await ready(world);
    (world.gh.issues.get(issue) as { state: string }).state = "closed";
    const closed = await world.cli([...args, "--execute"]);
    expect([closed.code, closed.json.error]).toEqual([1, "stale"]);
    expect(writes(world)).toEqual({ pulls: 0, comments: 0, branch: "" });
  });

  test("an edit racing the push stops before any pull request write and reports the partial effect", async () => {
    world = createWorld();
    const { issue, args } = await ready(world);
    // Reads of the issue: deliver preflight, publish preflight, boundary 1 (before the push),
    // boundary 2 (after it). The edit lands between the push and boundary 2.
    let reads = 0;
    const racing = (async (input: string | URL | Request, init?: RequestInit) => {
      if (
        (init?.method ?? "GET") === "GET" &&
        new URL(String(input)).pathname.endsWith(`/issues/${issue}`)
      ) {
        reads += 1;
        if (reads === 4) editSpecification(world, issue);
      }
      return world.gh.fetchImpl(input, init);
    }) as typeof fetch;
    const run = await deliverWith(world, [...args, "--execute"], racing);
    expect([run.code, run.json.delivery, run.json.failedStage]).toEqual([
      4,
      "incomplete",
      "publish",
    ]);
    expect(run.json.error.code).toBe("stale");
    expect(run.json.error.message).toContain("after the branch was pushed");
    expect(run.json.error.detail.partial).toMatchObject({ pushed: "origin/agent/demo-001" });
    const after = writes(world);
    expect([after.pulls, after.comments]).toEqual([0, 0]);
    expect(after.branch).toContain("agent/demo-001");
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.deliveries?.map((d) => [d.outcome, d.failedStage])).toEqual([
      ["incomplete", "publish"],
    ]);
  });

  test("a missing capability is refused in the dry run, before any write", async () => {
    world = createWorld({
      config: baseConfig({
        security: {
          capabilities: ["pulls:create", "pulls:update"],
          credentials: { source: "env", variable: "ACME_TOKEN" },
          authorization: { mode: "operator" },
        },
      }),
    });
    const { args } = await ready(world);
    for (const extra of [[], ["--execute"]]) {
      const r = await world.cli([...args, ...extra]);
      expect([r.code, r.json.error]).toEqual([2, "config-invalid"]);
      expect(r.json.detail.missing).toEqual(["issues:comment"]);
    }
    expect(writes(world)).toEqual({ pulls: 0, comments: 0, branch: "" });
  });
});
