import { afterEach, describe, expect, test } from "bun:test";
import { main } from "../src/cli.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// `spec adopt`: an existing hand-written issue becomes a ticket's specification in place — its
// own title and text, a provenance comment first, the body rewritten only if it is still what
// was reviewed. Never a replacement of an existing specification, never an execution grant.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-001";
const HAND_TITLE = "DEMO-001 — add the widget command";
const HAND_BODY =
  "## Objective\r\nAdd a `widget` command.  \r\n\r\n## Acceptance\r\n- prints widget\r\n";

const governed = (
  capabilities = ["pulls:create", "pulls:update", "issues:comment", "issues:update"],
) =>
  baseConfig({
    security: {
      capabilities,
      credentials: { source: "env", variable: "ACME_TOKEN" },
      authorization: { mode: "operator" },
    },
  });

function handWritten(w: World, body = HAND_BODY, title = HAND_TITLE) {
  return w.gh.seedIssue({ title, body }).number;
}
const issueOf = (w: World, n: number) =>
  w.gh.issues.get(n) as { title: string; body: string; state: string };
const commentsOn = (w: World, n: number) =>
  [...w.gh.comments.values()].filter((c) => (c as { issue: number }).issue === n) as {
    body: string;
  }[];

async function adopt(w: World, issue: number, extra: string[] = []) {
  return w.cli(["spec", "adopt", TICKET, "--issue", String(issue), ...extra]);
}

describe("spec adopt", () => {
  test("the dry run writes nothing and prints the content digest to execute with", async () => {
    world = createWorld({ config: governed() });
    const issue = handWritten(world);
    const dry = await adopt(world, issue);
    expect(dry.code).toBe(0);
    expect(dry.json).toMatchObject({
      action: "adopt",
      executed: false,
      adoption: { issueNumber: issue, titleKept: HAND_TITLE },
    });
    expect(dry.json.adoption.originalContentDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(issueOf(world, issue).body).toBe(HAND_BODY);
    expect(commentsOn(world, issue)).toHaveLength(0);
  });

  test("execute needs the reviewed digest; a wrong one is stale", async () => {
    world = createWorld({ config: governed() });
    const issue = handWritten(world);
    const none = await adopt(world, issue, ["--execute"]);
    expect([none.code, none.json.error]).toEqual([2, "usage"]);
    const wrong = await adopt(world, issue, [
      "--expect-content-digest",
      "0".repeat(64),
      "--execute",
    ]);
    expect([wrong.code, wrong.json.error]).toEqual([1, "stale"]);
    expect(issueOf(world, issue).body).toBe(HAND_BODY);
    expect(commentsOn(world, issue)).toHaveLength(0);
  });

  test("adoption keeps the title and text, records provenance, and start then accepts the issue", async () => {
    world = createWorld({ config: governed() });
    const issue = handWritten(world);
    const { adoption, digest } = (await adopt(world, issue)).json;
    const run = await adopt(world, issue, [
      "--expect-content-digest",
      adoption.originalContentDigest,
      "--execute",
    ]);
    expect(run.code).toBe(0);
    expect(run.json).toMatchObject({
      action: "adopted",
      digest,
      authorization: { mode: "operator" },
    });
    const after = issueOf(world, issue);
    expect(after.title).toBe(HAND_TITLE);
    expect(after.body).toContain("Add a `widget` command.");
    expect(after.body).toContain(`ticket=${TICKET} digest=${digest}`);
    const [record] = commentsOn(world, issue);
    expect(record?.body).toContain(adoption.originalContentDigest);
    expect(record?.body).toContain("does not authorize executing it");
    const started = await world.cli(["start", TICKET, "--issue", String(issue), "--no-provision"]);
    expect(started.code).toBe(0);
    expect(started.json.specification).toEqual({ issueNumber: issue, digest });
  });

  test("a rerun is an idempotent replay: no second comment, no second write", async () => {
    world = createWorld({ config: governed() });
    const issue = handWritten(world);
    const { adoption } = (await adopt(world, issue)).json;
    const args = ["--expect-content-digest", adoption.originalContentDigest, "--execute"];
    await adopt(world, issue, args);
    const again = await adopt(world, issue, args);
    expect([again.code, again.json.action]).toEqual([0, "replayed"]);
    expect(commentsOn(world, issue)).toHaveLength(1);
  });

  test("an issue edited after the dry run is refused, and nothing is written", async () => {
    world = createWorld({ config: governed() });
    const issue = handWritten(world);
    const { adoption } = (await adopt(world, issue)).json;
    issueOf(world, issue).body = `${HAND_BODY}\nAlso delete the database.\n`;
    const run = await adopt(world, issue, [
      "--expect-content-digest",
      adoption.originalContentDigest,
      "--execute",
    ]);
    expect([run.code, run.json.error]).toEqual([1, "stale"]);
    expect(commentsOn(world, issue)).toHaveLength(0);
  });

  test("never replaces a specification; refuses closed issues, pull requests and empty bodies", async () => {
    world = createWorld({ config: governed() });
    const other = world.specIssue("DEMO-002");
    const conflict = await adopt(world, other);
    expect([conflict.code, conflict.json.error]).toEqual([1, "conflict"]);
    const own = world.specIssue(TICKET);
    expect((await adopt(world, own)).json.action).toBe("replayed");
    issueOf(world, own).body = issueOf(world, own).body.replace("Build", "Destroy");
    const edited = await adopt(world, own);
    expect([edited.code, edited.json.error]).toEqual([1, "stale"]);
    const closed = handWritten(world);
    issueOf(world, closed).state = "closed";
    expect((await adopt(world, closed)).json.error).toBe("conflict");
    const empty = handWritten(world, "   \n");
    expect((await adopt(world, empty)).json.error).toBe("usage");
  });

  test("execute without issues:update is refused before any write", async () => {
    world = createWorld({ config: governed(["pulls:create", "pulls:update", "issues:comment"]) });
    const issue = handWritten(world);
    const { adoption } = (await adopt(world, issue)).json;
    const run = await adopt(world, issue, [
      "--expect-content-digest",
      adoption.originalContentDigest,
      "--execute",
    ]);
    expect([run.code, run.json.error]).toEqual([2, "config-invalid"]);
    expect(run.json.message).toContain("issues:update");
    expect(commentsOn(world, issue)).toHaveLength(0);
    expect(issueOf(world, issue).body).toBe(HAND_BODY);
  });

  test("a partial run (record written, body write failed) is reported and finished by a rerun", async () => {
    world = createWorld({ config: governed() });
    const issue = handWritten(world);
    const { adoption } = (await adopt(world, issue)).json;
    const args = [
      "spec",
      "adopt",
      TICKET,
      "--issue",
      String(issue),
      "--expect-content-digest",
      adoption.originalContentDigest,
      "--execute",
      "--json",
    ];
    let failed = false;
    const failing = (async (input: string | URL | Request, init?: RequestInit) => {
      if (
        init?.method === "PATCH" &&
        new URL(String(input)).pathname.endsWith(`/issues/${issue}`) &&
        !failed
      ) {
        failed = true;
        return new Response(JSON.stringify({ message: "Server Error" }), { status: 500 });
      }
      return world.gh.fetchImpl(input, init);
    }) as typeof fetch;
    const sink = { out: () => {}, err: () => {} };
    const first = await main(args, { ...world.rt(), fetchImpl: failing }, sink);
    expect(first).not.toBe(0);
    expect(commentsOn(world, issue)).toHaveLength(1);
    expect(issueOf(world, issue).body).toBe(HAND_BODY);
    const done = await adopt(world, issue, args.slice(5, 8));
    expect([done.code, done.json.action]).toEqual([0, "adopted"]);
    expect(commentsOn(world, issue)).toHaveLength(1);
  });
});
