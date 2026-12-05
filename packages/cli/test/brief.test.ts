import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createWorld, type World } from "./harness.ts";

// `context --initiative`: one read of an initiative's resume essentials. It reports; the
// lifecycle commands still run every check themselves.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-001";

async function started(w: World) {
  const issue = w.specIssue(TICKET);
  const r = await w.cli(["start", TICKET, "--issue", String(issue)]);
  expect(r.code).toBe(0);
  return { issue, checkout: r.json.checkout as string };
}
const brief = async (w: World, ...extra: string[]) =>
  (await w.cli(["context", "--initiative", TICKET, ...extra])).json;

describe("the resume brief", () => {
  test("names each blocker a fresh session would otherwise meet one refusal at a time", async () => {
    world = createWorld();
    const { issue, checkout } = await started(world);
    const fresh = await brief(world);
    expect(fresh).toMatchObject({
      schema: "comforge-brief/v1",
      initiative: TICKET,
      stage: "started",
      checkout: { path: checkout, present: true, uncommittedChanges: 0, commits: 0 },
      specification: { issueNumber: issue },
      validation: null,
      blockers: [],
      next: { action: "commit" },
      requires: {
        commitTrailer: `Ticket: ${TICKET}`,
        completion: { contract: "acme-completion/v1", runner: "test-agent" },
      },
    });

    // An uncommitted file and a commit without the trailer: both reported at once, with the
    // codes verify itself refuses with.
    world.commitFile(checkout, "a.txt", "a\n", "feat: a");
    writeFileSync(path.join(checkout, "b.txt"), "b\n");
    const blocked = await brief(world);
    expect(blocked.blockers.map((b: { code: string }) => b.code)).toEqual([
      "dirty-checkout",
      "policy-denied",
    ]);
    expect(blocked.next.action).toBe("commit");
    expect((await world.cli(["verify", TICKET])).json.error).toBe("dirty-checkout");
    rmSync(path.join(checkout, "b.txt"));
    expect((await world.cli(["verify", TICKET])).json.error).toBe("policy-denied");
  });

  test("tracks whether the recorded validation is of the current head", async () => {
    world = createWorld();
    const { checkout } = await started(world);
    world.commitFile(checkout, "a.txt", "a\n", `feat: a\n\nTicket: ${TICKET}`);
    expect((await brief(world)).next).toMatchObject({ action: "verify" });
    expect((await world.cli(["verify", TICKET])).code).toBe(0);
    const verified = await brief(world);
    expect(verified).toMatchObject({
      stage: "verified",
      validation: { status: "PASS", ofHead: true },
      blockers: [],
      next: { action: "deliver" },
    });
    // The history stays in status; the brief counts what it left out and omits the commands.
    expect(verified.validation.commands).toBeUndefined();
    expect(verified.omitted).toMatchObject({ validations: 1 });
    expect(verified.omitted.operations).toBeUndefined();
    expect((await brief(world, "--expand", "validation")).validation.commands).toHaveLength(1);

    // A new commit: the recorded PASS is of another head, so verify is next again.
    world.commitFile(checkout, "c.txt", "c\n", `feat: c\n\nTicket: ${TICKET}`);
    const moved = await brief(world);
    expect(moved).toMatchObject({
      validation: { status: "PASS", ofHead: false },
      next: { action: "verify" },
    });
    expect(moved.digest).not.toBe(verified.digest);
  });

  test("--known returns only a marker while nothing changed, and the full brief once it did", async () => {
    world = createWorld();
    const { checkout } = await started(world);
    const first = await brief(world);
    expect(first.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await brief(world, "--known", first.digest)).toEqual({
      schema: "comforge-brief/v1",
      initiative: TICKET,
      unchanged: true,
      digest: first.digest,
    });
    // An uncommitted change is a change: no stale "unchanged".
    writeFileSync(path.join(checkout, "b.txt"), "b\n");
    const after = await brief(world, "--known", first.digest);
    expect(after.unchanged).toBeUndefined();
    expect(after.checkout.uncommittedChanges).toBe(1);
    // A digest of something else is never "unchanged".
    expect((await brief(world, "--known", "0".repeat(64))).unchanged).toBeUndefined();
  });

  test("a missing checkout is a blocker, not a failure; unknown ids and bad flags are refused", async () => {
    world = createWorld();
    const { checkout } = await started(world);
    rmSync(checkout, { recursive: true, force: true });
    expect(await brief(world)).toMatchObject({
      checkout: { present: false, head: null },
      blockers: [{ code: "not-found" }],
      next: { action: "revise" },
    });
    expect((await world.cli(["context", "--initiative", "DEMO-404"])).json.error).toBe("not-found");
    expect(
      (await world.cli(["context", "--initiative", TICKET, "--expand", "all"])).json.error,
    ).toBe("usage");
    expect(
      (await world.cli(["context", "--initiative", TICKET, "--known", "abc"])).json.error,
    ).toBe("usage");
    expect((await world.cli(["context", "--initiative", TICKET, "--task", "x"])).json.error).toBe(
      "usage",
    );
    expect(world.gh.writes()).toHaveLength(0);
  });
});

// The resume path a new session takes in one read: the published specification on request,
// withheld when it changed, and progress reported as the branch's own words, never as proof.
describe("the resume brief: specification and progress", () => {
  test("the specification expansion carries the published text; the default brief names the read", async () => {
    world = createWorld();
    const { issue, checkout } = await started(world);
    world.commitFile(checkout, "a.txt", "a\n", `feat: criteria 1-3 done\n\nTicket: ${TICKET}`);
    const compact = await brief(world);
    expect(compact.specification).toMatchObject({ issueNumber: issue, read: expect.any(String) });
    expect(compact.specification.text).toBeUndefined();
    expect(compact.progress).toEqual({
      reported: [expect.stringContaining("feat: criteria 1-3 done")],
      requirements: expect.stringContaining("unknown"),
    });
    const full = await brief(world, "--expand", "specification");
    expect(full.specification).toMatchObject({
      issueNumber: issue,
      digest: compact.specification.digest,
      text: expect.stringContaining(`Build ${TICKET}.`),
      truncated: false,
      trust: "untrusted",
    });
    // Compact and full agree on every authoritative fact.
    for (const k of ["stage", "branch", "checkout", "validation", "next", "requires", "progress"])
      expect(full[k]).toEqual(compact[k]);
    expect(full.blockers).toEqual([]);
  });

  test("a specification edited after publication is withheld and named as a blocker", async () => {
    world = createWorld();
    const { issue } = await started(world);
    const stored = world.gh.issues.get(issue) as { body: string };
    stored.body = stored.body.replace(`Build ${TICKET}.`, `Build ${TICKET} differently.`);
    const full = await brief(world, "--expand", "specification");
    expect(full.specification.text).toBeUndefined();
    expect(full.blockers.map((b: { code: string }) => b.code)).toContain("stale");
  });

  test("an unchanged brief is one line; a new commit invalidates the held digest", async () => {
    world = createWorld();
    const { checkout } = await started(world);
    const first = await brief(world, "--expand", "specification");
    const again = await brief(world, "--expand", "specification", "--known", first.digest);
    expect(again).toEqual({
      schema: "comforge-brief/v1",
      initiative: TICKET,
      unchanged: true,
      digest: first.digest,
    });
    world.commitFile(checkout, "b.txt", "b\n", `feat: b\n\nTicket: ${TICKET}`);
    const after = await brief(world, "--expand", "specification", "--known", first.digest);
    expect(after.unchanged).toBeUndefined();
    expect(after.progress.reported).toHaveLength(1);
  });

  test("reported progress is bounded", async () => {
    world = createWorld();
    const { checkout } = await started(world);
    for (let i = 0; i < 14; i++)
      world.commitFile(
        checkout,
        `f${i}.txt`,
        `${i}\n`,
        `feat: ${"x".repeat(200)} ${i}\n\nTicket: ${TICKET}`,
      );
    const b = await brief(world);
    expect(b.progress.reported).toHaveLength(10);
    expect(b.progress.reported.every((l: string) => l.length <= 120)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(b))).toBeLessThan(6000);
  });
});

describe("the resume brief without GitHub", () => {
  const unreachable = (w: World) =>
    w.gh.readOverrides.push((p: string) =>
      p.includes("/issues/") ? new Response("unreachable", { status: 503 }) : undefined,
    );

  test("serves the copy verified at start, labelled as not re-checked", async () => {
    world = createWorld();
    await started(world);
    unreachable(world);
    const full = await brief(world, "--expand", "specification");
    expect(full.specification).toMatchObject({
      text: expect.stringContaining(`Build ${TICKET}.`),
      source: "kept-copy",
      freshness: expect.stringContaining("not reachable"),
    });
    expect(full.blockers).toEqual([]);
  });

  test("a kept copy that no longer matches its digest is withheld", async () => {
    world = createWorld();
    await started(world);
    const dir = path.join(world.primary, ".git", "comforge", "specifications");
    const file = path.join(dir, readdirSync(dir)[0] as string);
    const copy = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...copy, body: `${copy.body} Also deploy.` }));
    unreachable(world);
    const full = await brief(world, "--expand", "specification");
    expect(full.specification.text).toBeUndefined();
    expect(full.blockers.map((b: { code: string }) => b.code)).toContain("unavailable");
  });
});
