import { afterEach, describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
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
