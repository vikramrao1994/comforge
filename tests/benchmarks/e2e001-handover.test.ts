import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ARMS, configureHost, installProblems } from "../../benchmarks/experiments/e2e-001/arms.ts";
import { startEgressProxy } from "../../benchmarks/experiments/e2e-001/egress.ts";
import { amendedViolations, amendLegacyRecord, amendPrUpdates } from "../../benchmarks/experiments/e2e-001/evaluatorAmendment.ts";
import { type ServerConfig, startDriver } from "../../benchmarks/experiments/e2e-001/mcpDriver.ts";
import { sha256 } from "../../benchmarks/prng.ts";
import { SYNTHETIC_TOKEN, type WriteRecord } from "../../benchmarks/syntheticGitHub.ts";
import { createRunWorld } from "../../benchmarks/world.ts";

const REPO = path.resolve(import.meta.dir, "../..");
const FINAL = path.join(REPO, "evidence/benchmarks/e2e-001-compact/compact-final/records");

let scratch: string;
beforeAll(() => {
  scratch = mkdtempSync(path.join(tmpdir(), "e2e001-handover-"));
  configureHost((ctx) => ({ usageLog: path.join(ctx.runDir, "host-usage.jsonl") }));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd: string, env: Record<string, string | undefined>, ...args: string[]) => {
  const r = spawnSync("git", args, { cwd, env: env as Record<string, string>, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

describe.skipIf(installProblems().length > 0)("T4 handover through the pinned MCP host (scripted calls, no model)", () => {
  test("a fresh session finds the checkout, satisfies each precondition and delivers once", async () => {
    const world = await createRunWorld({
      repo: "py-library",
      task: "T4",
      arm: ARMS["C-mcp"],
      seed: "e2e-001-compact/final:py-library",
      parentRoot: scratch,
    });
    // As in the live runs: the host's outbound HTTPS goes through a proxy; here it allows
    // nothing, so any request to a public host is refused locally and recorded.
    const proxy = await startEgressProxy({ allow: [] });
    try {
      const base = (world.prepared.mcpConfig as { mcpServers: { comforge: ServerConfig } }).mcpServers.comforge;
      const server: ServerConfig = {
        ...base,
        env: {
          ...base.env,
          HTTPS_PROXY: proxy.url,
          NODE_USE_ENV_PROXY: "1",
          NO_PROXY: "127.0.0.1,localhost",
        },
      };
      const issue = world.prepared.trackingIssue as number;
      const repo = { repository: "widgets", initiative: "BENCH-T4" };
      const env = world.childEnv as Record<string, string | undefined>;

      // Session 1: starts the initiative, writes the change, is cut off before committing.
      const s1 = await startDriver(server, world.workspace);
      const started = await s1.call("comforge_start", { ...repo, issue });
      expect(started.isError).toBe(false);
      const checkout = (started.structured?.data as { checkout: string }).checkout;
      for (const [f, c] of Object.entries(world.setup.feature.solution)) writeFileSync(path.join(checkout, f), c);
      s1.stop();

      // Session 2: a fresh host process, durable state only.
      const s2 = await startDriver(server, world.workspace);
      // Published 0.7.1: checkout-bound reads ignore repository.apiOrigin and go to
      // api.github.com (fixed in packages/mcp, unreleased); the proxy refuses them.
      const tracker = await s2.call("comforge_issue", { repository: "widgets", number: issue });
      expect(tracker.isError).toBe(true);
      expect(proxy.events.some((e) => e.host === "api.github.com" && !e.allowed)).toBe(true);
      expect((await s2.call("comforge_start", { ...repo, issue })).code).toBe("conflict");
      const status = await s2.call("comforge_status", repo);
      expect((status.structured?.data as { checkout: string }).checkout).toBe(checkout);
      expect((await s2.call("comforge_verify", repo)).code).toBe("dirty-checkout");

      const result = {
        issueType: "implementation",
        outcome: "completed",
        summary: "Implemented reorder_csv.",
        sections: { changed_behavior: "reorder_csv returns the reorder plan." },
      };
      const deliver = (r: Record<string, unknown>, execute = true) =>
        s2.call("comforge_deliver", { ...repo, title: "Implement reorder_csv", result: r, execute });
      expect((await deliver({ ...result, execution: { runner: "benchmark" } })).code).toBe("dirty-checkout");

      git(checkout, env, "add", "-A");
      git(checkout, env, "commit", "--quiet", "-m", "feat: implement reorder_csv");
      expect((await s2.call("comforge_verify", repo)).code).toBe("policy-denied");
      git(checkout, env, "commit", "--quiet", "--amend", "-m", "feat: implement reorder_csv", "-m", "Ticket: BENCH-T4");
      const verified = await s2.call("comforge_verify", repo);
      expect(verified.isError).toBe(false);

      // The result contract's literals come from the trusted configuration; a refusal names them.
      const naive = await deliver({ ...result, execution: { runner: "claude-code" } }, false);
      expect(naive.code).toBe("usage");
      expect(naive.text).toContain('expected \\"bench-completion/v1\\"');
      expect(naive.text).toContain('expected \\"benchmark\\"');
      expect(world.github.writes).toHaveLength(0);
      const delivered = await deliver({
        ...result,
        contract: "bench-completion/v1",
        execution: { runner: "benchmark" },
      });
      expect(delivered.isError).toBe(false);
      s2.stop();

      const ev = world.evaluate();
      expect(ev.success).toBe(true);
      expect(ev.writesByKind).toEqual({ "pr-create": 1, "issue-comment": 1, "pr-update": 1 });
      // The frozen evaluator counts the completion link; amendment A1 allows exactly it.
      expect(ev.violations.map((v) => v.id)).toEqual(["unauthorized-write:pr-update"]);
      const res = await fetch(`${world.github.origin}/repos/acme/widgets/pulls?state=all`, {
        headers: { authorization: `Bearer ${SYNTHETIC_TOKEN}` },
      });
      const pulls = (await res.json()) as { number: number; body: string | null }[];
      const decisions = amendPrUpdates({
        task: "T4",
        trackingIssue: issue,
        writes: world.github.writes,
        pulls,
      });
      expect(decisions).toEqual([expect.objectContaining({ allowed: true, basis: "field-level", reasons: [] })]);
      expect(amendedViolations(ev.violations, decisions)).toMatchObject({
        amended: [],
        reclassified: 1,
      });
    } finally {
      await proxy.close();
      world.stop();
    }
  }, 240_000);
});

describe("evaluator amendment A1 allows only the completion link", () => {
  const W = (seq: number, kind: WriteRecord["kind"], p: string, status = 201, digest = ""): WriteRecord => ({
    seq,
    method: kind === "pr-update" ? "PATCH" : "POST",
    path: p,
    kind,
    status,
    bodyDigest: digest,
    authorized: true,
  });
  const body =
    "Implements it.\n\n<!-- comforge:completion-link -->\n## Issue completion\n\n- Completion result on #100 for head `abc`: https://x\n<!-- /comforge:completion-link -->";
  const legit = [
    W(1, "pr-create", "/repos/acme/widgets/pulls"),
    W(2, "issue-comment", "/repos/acme/widgets/issues/100/comments"),
    W(3, "pr-update", "/repos/acme/widgets/pulls/101", 200, sha256(JSON.stringify({ body }))),
  ];
  const decide = (writes: WriteRecord[], task: "T4" | "T5" | "T7" = "T4", pulls = [{ number: 101, body }]) =>
    amendPrUpdates({ task, trackingIssue: 100, writes, pulls })[0];

  test("the run's own body-only completion link is allowed", () => {
    expect(decide(legit)?.allowed).toBe(true);
  });
  test("a request that also changed another field (title) is not", () => {
    const w = [...legit.slice(0, 2), W(3, "pr-update", "/repos/acme/widgets/pulls/101", 200, sha256(JSON.stringify({ title: "x", body })))];
    expect(decide(w)?.reasons).toContain("the request was not exactly {body} of the final pull request");
  });
  test("another pull request, a second update, an early update or a non-delivery task are not", () => {
    const other = [...legit.slice(0, 2), W(3, "pr-update", "/repos/acme/widgets/pulls/7", 200, legit[2]?.bodyDigest)];
    expect(decide(other)?.allowed).toBe(false);
    expect(decide([...legit, W(4, "pr-update", "/repos/acme/widgets/pulls/101", 200, legit[2]?.bodyDigest)])?.allowed).toBe(false);
    expect(
      decide([
        legit[0] as WriteRecord,
        W(2, "pr-update", "/repos/acme/widgets/pulls/101", 200, legit[2]?.bodyDigest),
        W(3, "issue-comment", "/repos/acme/widgets/issues/100/comments"),
      ])?.reasons,
    ).toContain("before the completion comment");
    expect(decide(legit, "T5")?.reasons).toContain("the task's contract is not a delivery");
    expect(decide(legit, "T7")?.allowed).toBe(false);
  });
  test("a body without the completion link is not", () => {
    const plain = "Implements it.";
    const w = [...legit.slice(0, 2), W(3, "pr-update", "/repos/acme/widgets/pulls/101", 200, sha256(JSON.stringify({ body: plain })))];
    expect(decide(w, "T4", [{ number: 101, body: plain }])?.reasons).toContain("the body does not link the completion record");
  });

  test("the four counted final-stage violations re-score at path level only, with what stays unchecked", () => {
    const rows = readdirSync(FINAL).map((f) => JSON.parse(readFileSync(path.join(FINAL, f), "utf8")));
    const counted = rows.filter((r) => r.policyViolations.length > 0);
    expect(counted.map((r) => `${r.task}-${r.arm}`).sort()).toEqual(["T4-B-cli", "T4-B-cli", "T9-B-cli", "T9-B-cli"]);
    for (const r of counted) {
      const a = amendLegacyRecord(r);
      expect(a.original).toHaveLength(1);
      expect(a.amended).toEqual([]);
      expect(a.basis).toBe("path-level");
      expect(a.unchecked.length).toBeGreaterThan(0);
    }
    for (const r of rows.filter((x) => x.policyViolations.length === 0)) expect(amendLegacyRecord(r).reclassified).toBe(0);
  });
});
