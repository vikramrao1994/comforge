import { describe, expect, test } from "bun:test";
import type { DispatchConfig } from "../src/config.ts";
import { restartPaths } from "../src/reload.ts";
import { config, rig } from "./harness.ts";

// Issue #206 R1: a running watch takes on a saved configuration between jobs, when it is safe.
const known = (id: string) => id === "claude-code" || id === "codex";
const base = (): DispatchConfig => config();
// biome-ignore lint/suspicious/noExplicitAny: a test edits a parsed configuration freely
const edit = (f: (c: Record<string, any>) => void) => {
  const c = JSON.parse(JSON.stringify(base()));
  f(c);
  return c as DispatchConfig;
};

describe("what a running watch may take on", () => {
  test("limits, recovery, revocations and a repository's command policy are reloadable", () => {
    expect(restartPaths(base(), base(), known)).toEqual([]);
    expect(
      restartPaths(
        base(),
        edit((c) => {
          c.limits.maxAttempts = 3;
          c.recovery.enabled = true;
        }),
        known,
      ),
    ).toEqual([]);
    expect(
      restartPaths(
        base(),
        edit((c) => {
          c.authorization.revoked = ["x"];
        }),
        known,
      ),
    ).toEqual([]);
    const key = Object.keys(base().repositories)[0] as string;
    expect(
      restartPaths(
        base(),
        edit((c) => {
          c.repositories[key].agentPolicy = { mode: "enforce", commands: ["bun run test"] };
          c.repositories[key].tdd = "enforce";
        }),
        known,
      ),
    ).toEqual([]);
  });

  test("identity, checkouts, secrets, MCP servers, unknown agents, events and isolation need a restart", () => {
    const key = Object.keys(base().repositories)[0] as string;
    const paths = restartPaths(
      base(),
      edit((c) => {
        c.repositories[key].checkout = "/elsewhere";
        c.repositories[key].agentPolicy = {
          secrets: { acknowledge: "agent-reads-values", pass: [{ name: "A_KEY" }] },
        };
        c.agents.allowed = ["claude-code", "relay"];
        c.isolation = { deployment: "container" };
      }),
      known,
    );
    expect(paths).toEqual([
      "agents.allowed",
      "isolation",
      `repositories.${key}.agentPolicy.secrets`,
      `repositories.${key}.checkout`,
    ]);
    expect(
      restartPaths(
        base(),
        edit((c) => {
          c.repositories.other = { ...c.repositories[key] };
        }),
        known,
      ),
    ).toEqual(["repositories.other"]);
  });
});

describe("a watch between jobs", () => {
  test("applies a reloadable configuration once nothing runs, and reports one that needs a restart", async () => {
    const r = rig();
    const results: unknown[] = [];
    const next = [
      edit((c) => {
        c.limits.maxAttempts = 3;
        c.recovery.enabled = true;
      }),
      edit((c) => {
        c.limits.maxAttempts = 3;
        c.recovery.enabled = true;
        c.agents.allowed = ["claude-code", "relay"];
      }),
    ];
    await r.dispatcher.watch({
      drain: new AbortController().signal,
      abort: new AbortController().signal,
      maxCycles: 3,
      sleep: async () => {},
      reload: async () => next.shift() ?? null,
      onReload: (x) => results.push(x),
    });
    expect(results).toEqual([{ applied: true }, { applied: false, restart: ["agents.allowed"] }]);
    // What was applied is what the next reads see.
    expect(
      (await r.dispatcher.doctor({ offline: true })).checks.find(
        (c: { id: string }) => c.id === "recovery",
      )?.detail,
    ).toContain("limits.maxAttempts 3");
  });
});
