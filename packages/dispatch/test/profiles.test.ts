import { describe, expect, test } from "bun:test";
import {
  claudeCode,
  codex,
  estimateTokens,
  LaunchProfileSchema,
  opencode,
  type ProfileRefusal,
  profileEnvironment,
  profileHolds,
  profileOptions,
  resolveProfile,
  totalTokens,
  type UsageSample,
} from "../src/index.ts";
import { claudeUsage, codexUsage, opencodeUsage } from "../src/usage.ts";
import { config, DIGEST, REPO_ID, rig } from "./harness.ts";

// Issue #216 (R2): the model, effort and limits a person chooses, what binds them, and the token
// accounting beside them.

const claude = (entry: Record<string, unknown> = {}) =>
  config({ agents: { allowed: ["claude-code", "codex"], clients: { "claude-code": entry } } });
const refusal = (f: () => unknown): string => {
  try {
    f();
  } catch (error) {
    return (error as ProfileRefusal).reason;
  }
  return "accepted";
};

describe("launch profiles", () => {
  test("a pinned model is never overridden; a list is the only choice; else any well-formed name", () => {
    expect(
      refusal(() => resolveProfile(claude({ model: "opus" }), claudeCode, { modelId: "haiku" })),
    ).toBe("profile-model-pinned");
    expect(
      refusal(() => resolveProfile(claude({ model: "opus" }), claudeCode, { modelId: "opus" })),
    ).toBe("accepted");
    const list = claude({ model: "opus", models: ["opus", "sonnet"] });
    expect(refusal(() => resolveProfile(list, claudeCode, { modelId: "sonnet" }))).toBe("accepted");
    expect(refusal(() => resolveProfile(list, claudeCode, { modelId: "haiku" }))).toBe(
      "profile-model-not-allowed",
    );
    expect(refusal(() => resolveProfile(claude(), claudeCode, { modelId: "any-model-1" }))).toBe(
      "accepted",
    );
    for (const bad of ["--dangerously-skip-permissions", "a b", "x;rm", "", "$(id)"])
      expect(refusal(() => resolveProfile(claude(), claudeCode, { modelId: bad }))).toBe(
        "profile-model-not-allowed",
      );
  });

  test("an option a client does not document is refused, never dropped", () => {
    expect(refusal(() => resolveProfile(claude(), claudeCode, { effort: "ultra" }))).toBe(
      "profile-effort-unsupported",
    );
    expect(refusal(() => resolveProfile(claude(), opencode, { effort: "high" }))).toBe(
      "profile-effort-unsupported",
    );
    expect(refusal(() => resolveProfile(claude(), codex, { maxOutputTokens: 4096 }))).toBe(
      "profile-budget-unsupported",
    );
    expect(profileOptions(claude(), codex).budget.maxOutputTokens).toBe("unsupported");
    expect(profileOptions(claude(), claudeCode).model.access).toBe("unknown");
    expect(profileOptions(claude(), claudeCode).budget.maxOutputTokens).toBe(
      "advisory-per-response",
    );
  });

  test("a profile sets only the adapter's own variables and has no room for anything else", () => {
    const p = resolveProfile(claude(), claudeCode, { effort: "low", maxOutputTokens: 8000 });
    expect(profileEnvironment(claudeCode, p)).toEqual({ CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8000" });
    expect(LaunchProfileSchema.safeParse({ ...p, env: { PATH: "/tmp" } }).success).toBe(false);
    expect(LaunchProfileSchema.safeParse({ ...p, args: ["--x"] }).success).toBe(false);
  });

  test("a changed configuration no longer holds an approved profile", () => {
    const p = resolveProfile(claude(), claudeCode, { modelId: "sonnet" });
    expect(profileHolds(claude(), claudeCode, p)).toBe(true);
    expect(profileHolds(claude({ model: "opus" }), claudeCode, p)).toBe(false);
    expect(profileHolds(claude(), codex, p)).toBe(false);
  });

  test("the approved profile reaches the client's documented options and the attempt's record", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    const jobId = (await r.store.list())[0]?.operationId as string;
    await r.dispatcher.authorize({
      jobId,
      expectDigest: DIGEST,
      agents: ["claude-code"],
      profile: { modelId: "sonnet", effort: "high", maxThinkingTokens: 2048 },
    });
    await r.dispatcher.runOnce({ execute: true });
    const launch = r.world.spawned.find((s) => s.args[0] === "-p");
    const at = (flag: string) => launch?.args[launch.args.indexOf(flag) + 1];
    expect([at("--model"), at("--effort"), launch?.env.MAX_THINKING_TOKENS]).toEqual([
      "sonnet",
      "high",
      "2048",
    ]);
    const job = await r.store.get(jobId);
    expect([job?.state, job?.attempts[0]?.model, job?.attempts[0]?.profile?.effort]).toEqual([
      "completed",
      "sonnet",
      "high",
    ]);
    // The fake client reports no usage: said so, never invented.
    expect(job?.attempts[0]?.usage?.completeness).toBe("unavailable");
  });

  test("a policy that changed after the approval stops the launch before anything is spent", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    const jobId = (await r.store.list())[0]?.operationId as string;
    await r.dispatcher.authorize({
      jobId,
      expectDigest: DIGEST,
      agents: ["claude-code"],
      profile: { modelId: "sonnet" },
    });
    const later = rig({
      world: r.world,
      ledger: r.ledger,
      config: config({
        agents: { allowed: ["claude-code"], clients: { "claude-code": { model: "opus" } } },
      }),
    });
    await later.dispatcher.runOnce({ execute: true });
    const job = await later.store.get(jobId);
    expect([
      job?.state,
      job?.reason,
      job?.attempts.length,
      job?.authorization?.launchesUsed,
    ]).toEqual(["blocked", "profile-changed", 0, 0]);
  });

  test("a profile is for one agent and cannot be asked for one that is not allowed", async () => {
    const r = rig({
      config: config({ agents: { default: "claude-code", allowed: ["claude-code", "codex"] } }),
    });
    await r.dispatcher.scan({ record: true });
    const jobId = (await r.store.list())[0]?.operationId as string;
    const ask = (agents: string[]) =>
      r.dispatcher
        .authorize({ jobId, expectDigest: DIGEST, agents, profile: { modelId: "sonnet" } })
        .then(
          () => "accepted",
          (e: { detail?: { reason?: string }; code: string }) => e.detail?.reason ?? e.code,
        );
    expect(await ask(["claude-code", "codex"])).toBe("profile-needs-one-agent");
    expect(await ask(["opencode"])).toBe("policy-denied");
  });
});

describe("observed usage", () => {
  test("Claude: the result envelope, per model; an interrupted stream counts each message once", () => {
    const result = JSON.stringify({
      type: "result",
      usage: { input_tokens: 10, output_tokens: 5 },
      modelUsage: {
        "claude-a": {
          inputTokens: 10,
          outputTokens: 5,
          cacheReadInputTokens: 100,
          cacheCreationInputTokens: 7,
        },
        "claude-b": { inputTokens: 1, outputTokens: 2 },
      },
    });
    const whole = claudeUsage(result);
    expect(whole).toMatchObject({
      input: 11,
      output: 7,
      cacheRead: 100,
      cacheWrite: 7,
      completeness: "complete",
      models: ["claude-a", "claude-b"],
    });
    expect(totalTokens(whole)).toBe(125);
    const message = (id: string, output: number) =>
      JSON.stringify({
        type: "assistant",
        message: { id, model: "claude-a", usage: { input_tokens: 3, output_tokens: output } },
      });
    const cut = claudeUsage(
      [message("m1", 1), message("m1", 4), message("m2", 2), '{"type":"assis'].join("\n"),
    );
    expect(cut).toMatchObject({ input: 6, output: 6, completeness: "lower-bound" });
    expect(claudeUsage("not json").completeness).toBe("unavailable");
  });

  test("Codex: cached input is not counted twice and an unfinished turn is a lower bound", () => {
    const done = JSON.stringify({
      type: "turn.completed",
      usage: {
        input_tokens: 100,
        cached_input_tokens: 80,
        output_tokens: 9,
        reasoning_output_tokens: 4,
      },
    });
    expect(codexUsage(done)).toMatchObject({
      input: 20,
      cacheRead: 80,
      output: 9,
      reasoning: 4,
      completeness: "complete",
    });
    expect(totalTokens(codexUsage(done))).toBe(109);
    const started = JSON.stringify({ type: "turn.started" });
    expect(codexUsage([started, done, started].join("\n")).completeness).toBe("lower-bound");
    expect(codexUsage(started).completeness).toBe("unavailable");
  });

  test("OpenCode: a step repeated by id is counted once", () => {
    const step = (id: string) =>
      JSON.stringify({
        part: {
          id,
          type: "step-finish",
          tokens: { input: 5, output: 2, reasoning: 1, cache: { read: 3, write: 0 } },
        },
      });
    expect(opencodeUsage([step("a"), step("a"), step("b")].join("\n"))).toMatchObject({
      input: 10,
      // Reasoning is beside the visible output there, and part of output here: counted once.
      output: 6,
      reasoning: 2,
      cacheRead: 6,
      completeness: "complete",
    });
    expect(totalTokens(opencodeUsage(step("a")))).toBe(11);
  });
});

describe("estimates", () => {
  const now = Date.parse("2026-12-23T00:00:00Z");
  const like = {
    repositoryId: REPO_ID,
    client: "claude-code",
    model: null,
    kind: "initial" as const,
    checkpoint: "first" as const,
  };
  const sample = (total: number, over: Partial<UsageSample> = {}): UsageSample => ({
    ...like,
    endedAt: "2026-12-20T00:00:00Z",
    usage: { output: total, models: [], completeness: "complete" },
    ...over,
  });
  const estimate = (samples: UsageSample[], characters: number | null = 1000) =>
    estimateTokens({ characters, modelId: null, like, samples, now });

  test("no forecast from too little history, or from launches that are not comparable", () => {
    const four = [1, 2, 3, 4].map((n) => sample(n * 1000));
    expect(estimate(four).expectedTotal).toBeNull();
    expect(estimate(four).unavailable).toContain("5 are needed");
    for (const other of [
      sample(1, { model: "opus" }),
      sample(1, { client: "codex" }),
      sample(1, { kind: "revision" }),
      sample(1, { checkpoint: "continuation" }),
      sample(1, { repositoryId: 7 }),
      sample(1, { endedAt: "2026-01-01T00:00:00Z" }),
      sample(1, { usage: { models: [], completeness: "unavailable" } }),
    ])
      expect(estimate([...four, other]).expectedTotal).toBeNull();
  });

  const cutShort = (n: number) =>
    sample(n, { usage: { output: n, models: [], completeness: "lower-bound" } });
  test("percentiles of comparable complete launches", () => {
    expect(estimate([10, 20, 30, 40, 100].map((n) => sample(n))).expectedTotal).toMatchObject({
      p50: 30,
      p90: 100,
      sampleCount: 5,
      lowerBounds: 0,
      confidence: "low",
    });
  });

  test("an interrupted launch is never a total: it counts only where it cannot change the answer", () => {
    // Four complete ones are four, however many were cut short.
    const few = estimate([...[10, 20, 30, 40].map((n) => sample(n)), cutShort(100)]);
    expect(few.expectedTotal).toBeNull();
    expect(few.unavailable).toContain("4 comparable complete launches");
    expect(few.unavailable).toContain("1 more cut short");
    // The ninth of ten is not known when one that stopped early might have been it.
    const ten = Array.from({ length: 9 }, (_, i) => sample((i + 1) * 10));
    const early = estimate([...ten, cutShort(5)]);
    expect(early.expectedTotal).toBeNull();
    expect(early.unavailable).toContain("1 of 10");
    // One that had already used more than the rest is above both, whatever it would have reached.
    expect(estimate([...ten, cutShort(500)]).expectedTotal).toMatchObject({
      p50: 50,
      p90: 90,
      sampleCount: 10,
      lowerBounds: 1,
      confidence: "low",
    });
  });

  test("the starting context is a labelled range, and absent when the text could not be read", () => {
    expect(estimate([]).initialContext).toEqual({ low: 250, high: 400, method: "approximation" });
    expect(estimate([], null).initialContext).toBeNull();
    expect(estimate([]).assumptions.join(" ")).toContain("not a price");
  });

  test("a job's estimate reads its specification and starts nothing", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    const jobId = (await r.store.list())[0]?.operationId as string;
    const e = await r.dispatcher.estimate({ jobId, profile: { modelId: "sonnet" } });
    expect([e.profile.modelId, e.estimate.modelId, e.estimate.expectedTotal, e.launches]).toEqual([
      "sonnet",
      "sonnet",
      null,
      [],
    ]);
    expect(r.world.spawned).toEqual([]);
  });
});
