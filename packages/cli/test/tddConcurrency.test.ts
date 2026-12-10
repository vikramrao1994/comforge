import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openContext } from "../src/context.ts";
import { lookupTdd } from "../src/hooks/tdd.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// M3 of the PR #128 review: independent CLI processes competing for one cycle transition. The
// initiative record is a @comforge/ledger file ledger updated by compare-and-swap (its own
// conformance suite covers the ledger); this checks the TDD transitions built on it.

let world: World;
afterEach(() => world?.dispose());

const CLI = path.resolve(import.meta.dir, "..", "src", "cli.ts");
const SUM_TEST = `import { expect, test } from "bun:test";
import { sum } from "../src/sum.ts";
test("adds", () => { expect(sum(1, 2)).toBe(3); });
`;
const config = baseConfig({
  workflow: {
    tdd: {
      mode: "enforce",
      testPaths: ["test/**"],
      runner: {
        kind: "bun",
        run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
      },
    },
  },
});

/** One `comforge` process, as a separate OS process with its own module state. */
async function comforge(args: string[]): Promise<{ code: number; json: Record<string, unknown> }> {
  const p = Bun.spawn(["bun", CLI, ...args, "--json"], {
    cwd: world.primary,
    env: { ...world.env, ACME_TOKEN: "unused" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  return { code, json: JSON.parse(out || err) };
}

async function startWithTest(ticket: string) {
  const issue = world.specIssue(ticket);
  const started = await world.cli(["start", ticket, "--issue", String(issue), "--no-provision"]);
  const checkout = started.json.checkout as string;
  await world.cli([
    "tdd",
    "begin",
    ticket,
    "--criterion",
    "AC-1",
    "--expect",
    "adds",
    "--allow-missing",
  ]);
  mkdirSync(path.join(checkout, "test"), { recursive: true });
  writeFileSync(path.join(checkout, "test/sum.test.ts"), SUM_TEST);
  return checkout;
}

describe("cross-process transitions", () => {
  test("one of several racing processes commits RED; losers write nothing; a retry is refused", async () => {
    world = createWorld({ config });
    await startWithTest("DEMO-201");
    const results = await Promise.all(
      Array.from({ length: 4 }, () => comforge(["tdd", "red", "DEMO-201"])),
    );
    const winners = results.filter((r) => r.code === 0);
    expect(winners).toHaveLength(1);
    expect(winners[0]?.json.classification).toBe("accepted");
    for (const loser of results.filter((r) => r.code !== 0)) {
      expect(loser.code).toBe(1);
      expect(["conflict", "policy-denied"]).toContain(loser.json.error as string);
    }
    const record = await openContext(world.rt()).state.get("DEMO-201");
    const cycle = record?.tdd?.cycles[0];
    expect(cycle?.phase).toBe("red-verified");
    // Exactly the winner's evidence: no loser appended or overwrote a record.
    expect(cycle?.evidence.map((e) => [e.kind, e.classification])).toEqual([["red", "accepted"]]);
    expect(record?.tdd?.cycles).toHaveLength(1);
    // Retrying the same transition is refused, not applied twice.
    const retry = await comforge(["tdd", "red", "DEMO-201"]);
    expect([retry.code, (retry.json.detail as { reason: string }).reason]).toEqual([
      1,
      "tdd-phase-transition-denied",
    ]);
  }, 120_000);

  test("two initiatives in two checkouts race independently and stay bound to their own state", async () => {
    world = createWorld({ config });
    const a = await startWithTest("DEMO-201");
    const b = await startWithTest("DEMO-301");
    const [ra, rb] = await Promise.all([
      comforge(["tdd", "red", "DEMO-201"]),
      comforge(["tdd", "red", "DEMO-301"]),
    ]);
    expect([ra.code, rb.code]).toEqual([0, 0]);
    const state = openContext(world.rt()).state;
    for (const id of ["DEMO-201", "DEMO-301"]) {
      const r = await state.get(id);
      expect(r?.tdd?.cycles[0]?.evidence.map((e) => e.initiative)).toEqual([id]);
    }
    // The hook in each checkout reads that checkout's initiative.
    const la = lookupTdd(a);
    const lb = lookupTdd(b);
    expect([la.kind === "active" && la.initiative, lb.kind === "active" && lb.initiative]).toEqual([
      "DEMO-201",
      "DEMO-301",
    ]);
  }, 120_000);

  test("evidence is not reused after the workspace changes", async () => {
    world = createWorld({ config });
    const checkout = await startWithTest("DEMO-201");
    expect((await comforge(["tdd", "red", "DEMO-201"])).code).toBe(0);
    mkdirSync(path.join(checkout, "src"), { recursive: true });
    writeFileSync(
      path.join(checkout, "src/sum.ts"),
      "export const sum = (a: number, b: number) => a + b;\n",
    );
    expect((await comforge(["tdd", "green", "DEMO-201"])).code).toBe(0);
    // A change after GREEN: the no-op refactor would reuse GREEN's evidence, and is refused.
    writeFileSync(
      path.join(checkout, "src/sum.ts"),
      "export const sum = (a: number, b: number) => b + a;\n",
    );
    const noOp = await comforge(["tdd", "refactor", "DEMO-201", "--no-op"]);
    expect([noOp.code, (noOp.json.detail as { reason: string }).reason]).toEqual([
      1,
      "tdd-verification-incomplete",
    ]);
    // Revalidating the changed code is what completes the cycle.
    expect((await comforge(["tdd", "refactor", "DEMO-201"])).json.phase).toBe("cycle-complete");
  }, 120_000);
});
