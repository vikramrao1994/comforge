import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { audit, pseudonym } from "../../src/audit.ts";
import { isRedirectPattern, parseConfig, redirectAllowed } from "../../src/config.ts";
import { CONTROL_SCHEMA, parseControl, revokes } from "../../src/control.ts";
import type { Env } from "../../src/env.ts";
import { referenceReader } from "../../src/freshness.ts";
import { LEASE_MS, LIMITS, LimiterState } from "../../src/limitState.ts";
import type { Manifest } from "../../src/snapshotFormat.ts";

const SRC = path.join(import.meta.dirname, "..", "..", "src");

const env = (over: Partial<Env> = {}): Env =>
  ({
    ENVIRONMENT: "production",
    PUBLIC_ORIGIN: "https://mcp.comforge.dev",
    ALLOWED_GITHUB_USER_IDS: "1001",
    ALLOWED_REDIRECT_URIS: "https://claude.ai/api/mcp/auth_callback,http://127.0.0.1:*/callback",
    ALLOWED_ORIGINS: "",
    GITHUB_CLIENT_ID: "id",
    GITHUB_CLIENT_SECRET: "secret",
    AUDIT_PEPPER: "x".repeat(32),
    ...over,
  }) as Env;

describe("configuration", () => {
  test("a valid production configuration", () => {
    const c = parseConfig(env());
    expect(c.resource).toBe("https://mcp.comforge.dev/mcp");
    expect(c.host).toBe("mcp.comforge.dev");
    expect([...c.allowedUsers]).toEqual([1001]);
  });

  test("anything malformed or missing refuses to start, never a permissive default", () => {
    for (const over of [
      { PUBLIC_ORIGIN: "http://mcp.comforge.dev" },
      { PUBLIC_ORIGIN: "https://mcp.comforge.dev/path" },
      { PUBLIC_ORIGIN: "http://localhost:8790" },
      { ALLOWED_GITHUB_USER_IDS: "octocat" },
      { ALLOWED_GITHUB_USER_IDS: "1001,-1" },
      { ALLOWED_REDIRECT_URIS: "https://*.example.com/cb" },
      { ALLOWED_REDIRECT_URIS: "http://evil.example.com/cb" },
      { ALLOWED_ORIGINS: "https://a.example.com/path" },
      { AUDIT_PEPPER: "short" },
      { GITHUB_CLIENT_SECRET: "" },
      { ENVIRONMENT: "test" as Env["ENVIRONMENT"] },
    ])
      expect(() => parseConfig(env(over as Partial<Env>))).toThrow();
  });

  test("an empty user allowlist admits nobody", () => {
    expect(parseConfig(env({ ALLOWED_GITHUB_USER_IDS: "" })).allowedUsers.size).toBe(0);
  });

  test("redirects: exact https, and a loopback port wildcard only", () => {
    const allowed = parseConfig(env()).allowedRedirects;
    expect(redirectAllowed("https://claude.ai/api/mcp/auth_callback", allowed)).toBe(true);
    expect(redirectAllowed("http://127.0.0.1:53211/callback", allowed)).toBe(true);
    for (const uri of [
      "https://claude.ai/api/mcp/auth_callback/",
      "https://claude.ai/api/mcp/auth_callback?x=1",
      "https://evil.example/api/mcp/auth_callback",
      "http://127.0.0.1:53211/callback/extra",
      "http://127.0.0.1:0/callback",
      "http://127.0.0.1.evil.example:53211/callback",
      "http://localhost:53211/callback",
    ])
      expect({ uri, ok: redirectAllowed(uri, allowed) }).toEqual({ uri, ok: false });
    expect(isRedirectPattern("http://localhost:*/callback")).toBe(true);
    expect(isRedirectPattern("https://a.example/*")).toBe(false);
  });
});

describe("rate and concurrency", () => {
  test(`at most ${LIMITS.requestsPerMinute} a minute`, () => {
    const l = new LimiterState();
    for (let i = 0; i < LIMITS.requestsPerMinute; i += 1) {
      const a = l.acquire(1_000 + i);
      expect(a.ok).toBe(true);
      if (a.ok) l.release(a.lease);
    }
    expect(l.acquire(2_000)).toMatchObject({ ok: false, reason: "rate" });
    expect(l.acquire(61_000).ok).toBe(true);
  });

  test(`at most ${LIMITS.maxConcurrent} in flight; an unreleased lease expires`, () => {
    const l = new LimiterState();
    for (let i = 0; i < LIMITS.maxConcurrent; i += 1) expect(l.acquire(1_000).ok).toBe(true);
    expect(l.acquire(1_000)).toMatchObject({ ok: false, reason: "concurrency" });
    expect(l.acquire(1_000 + LEASE_MS).ok).toBe(true);
  });
});

describe("control state", () => {
  const manifest = {
    revision: "a".repeat(40),
    bundle: { logicalDigest: "b".repeat(64) },
    corpusPolicy: { version: 1 },
  } as Manifest;
  const valid = {
    schema: CONTROL_SCHEMA,
    revokedLogicalDigests: [],
    revokedRevisions: [],
    minimumPolicyVersion: 1,
  };

  test("missing, malformed or widened state is not a state", () => {
    for (const v of [
      null,
      {},
      { ...valid, schema: "x" },
      { ...valid, revokedLogicalDigests: ["nope"] },
      { ...valid, minimumPolicyVersion: 0 },
      { ...valid, allowEverything: true },
    ])
      expect(parseControl(v)).toBeNull();
    expect(parseControl(valid)).not.toBeNull();
  });

  test("revocation by digest, by revision and by policy version", () => {
    expect(revokes(valid as never, manifest)).toBe(false);
    expect(revokes({ ...valid, revokedLogicalDigests: ["b".repeat(64)] } as never, manifest)).toBe(
      true,
    );
    expect(revokes({ ...valid, revokedRevisions: ["a".repeat(40)] } as never, manifest)).toBe(true);
    expect(revokes({ ...valid, minimumPolicyVersion: 2 } as never, manifest)).toBe(true);
  });

  test("no source file writes the control namespace", () => {
    for (const file of readdirSync(SRC)) {
      const text = readFileSync(path.join(SRC, file), "utf8");
      expect({ file, writes: /KNOWLEDGE_CONTROL\s*\.\s*(put|delete)\b/.test(text) }).toEqual({
        file,
        writes: false,
      });
    }
  });
});

describe("freshness reference", () => {
  const head = "c".repeat(40);
  test("a verified head, cached", async () => {
    let calls = 0;
    const r = referenceReader({}, "o/n", {
      fetch: (async () => {
        calls += 1;
        return new Response(head);
      }) as never,
      now: () => 0,
    });
    expect(await r.read()).toEqual({ referenceHead: head });
    expect(await r.read()).toEqual({ referenceHead: head });
    expect(calls).toBe(1);
  });

  test("an outage, an error status or a malformed answer is unknown (null), never current", async () => {
    for (const fetcher of [
      async () => {
        throw new Error("network");
      },
      async () => new Response("rate limited", { status: 403 }),
      async () => new Response("<html>"),
    ])
      expect(await referenceReader({}, "o/n", { fetch: fetcher as never }).read()).toEqual({
        referenceHead: null,
      });
  });
});

describe("audit", () => {
  test("a closed set of keys; nothing else is written", () => {
    const lines: string[] = [];
    audit(
      {
        type: "mcp-request",
        at: "t",
        requestId: "r",
        principal: "p_x",
        outcome: "ok",
        environment: "production",
        // @ts-expect-error: not an audit field, must be dropped
        query: "secret question",
        token: "Bearer abc",
      },
      (l) => lines.push(l),
    );
    expect(lines[0]).not.toContain("secret question");
    expect(lines[0]).not.toContain("Bearer");
    expect(Object.keys(JSON.parse(lines[0] ?? "{}")).sort()).toEqual(
      ["at", "environment", "outcome", "principal", "requestId", "type"].sort(),
    );
  });

  test("pseudonyms are stable, keyed and not the id", async () => {
    const a = await pseudonym("k".repeat(32), "github:1001");
    expect(a).toBe(await pseudonym("k".repeat(32), "github:1001"));
    expect(a).not.toBe(await pseudonym("j".repeat(32), "github:1001"));
    expect(a).not.toContain("1001");
    await expect(pseudonym("short", "github:1")).rejects.toThrow();
  });
});
