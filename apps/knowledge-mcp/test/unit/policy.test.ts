import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { audit, pseudonym } from "../../src/audit.ts";
import { isRedirectPattern, parseConfig, redirectAllowed } from "../../src/config.ts";
import {
  CONTROL_SCHEMA,
  CONTROL_TTL_MS,
  ControlCache,
  KV_CACHE_TTL_S,
  parseControl,
  revokes,
} from "../../src/control.ts";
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

  test("the committed production configuration parses, and admits exactly its clients", () => {
    const source = readFileSync(path.join(SRC, "..", "wrangler.jsonc"), "utf8");
    const json = source
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n");
    const production = JSON.parse(json).env.production.vars as Partial<Env>;
    const c = parseConfig(env(production));
    expect(c.origin).toBe("https://mcp.comforge.dev");
    expect([...c.allowedUsers]).toEqual([178775109]);
    for (const uri of [
      "http://127.0.0.1:53211/callback",
      "http://localhost:53211/callback",
      "https://chatgpt.com/connector_platform_oauth_redirect",
    ])
      expect({ uri, ok: redirectAllowed(uri, c.allowedRedirects) }).toEqual({ uri, ok: true });
    for (const uri of [
      "https://chatgpt.com/connector/oauth/abc123",
      "https://chatgpt.com/connector_platform_oauth_redirect/",
      "https://chatgpt.com/connector_platform_oauth_redirect?next=https://evil.example",
      "http://chatgpt.com/connector_platform_oauth_redirect",
      "https://chatgpt.com.evil.example/connector_platform_oauth_redirect",
      "https://claude.ai/api/mcp/auth_callback",
    ])
      expect({ uri, ok: redirectAllowed(uri, c.allowedRedirects) }).toEqual({ uri, ok: false });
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

  describe("as one Durable Object sees it (ControlCache)", () => {
    const clock = () => {
      let t = 1_000_000;
      return {
        now: () => t,
        advance: (ms: number) => {
          t += ms;
        },
      };
    };
    const reader = (answers: unknown[]) => {
      let i = 0;
      const calls = { n: 0 };
      const read = async () => {
        calls.n += 1;
        const a = answers[Math.min(i++, answers.length - 1)];
        if (a instanceof Error) throw a;
        return parseControl(a);
      };
      return { read, calls };
    };
    const revokedHere = { ...valid, revokedLogicalDigests: ["b".repeat(64)] };

    test("a valid state is reused within the TTL, then read again", async () => {
      const c = clock();
      const r = reader([valid, revokedHere]);
      const cache = new ControlCache(r.read, c.now, CONTROL_TTL_MS);
      expect(await cache.check(manifest)).toBeNull();
      c.advance(CONTROL_TTL_MS - 1);
      expect(await cache.check(manifest)).toBeNull(); // the held state, within the TTL
      expect(r.calls.n).toBe(1);
      c.advance(1);
      expect(await cache.check(manifest)).toBe("revoked"); // the new state after it
      expect(r.calls.n).toBe(2);
    });

    test("after the TTL, an unreadable or malformed state serves nothing (no stale-if-error)", async () => {
      for (const bad of [new Error("kv down"), null, { ...valid, schema: "x" }]) {
        const c = clock();
        const cache = new ControlCache(reader([valid, bad]).read, c.now, CONTROL_TTL_MS);
        expect(await cache.check(manifest)).toBeNull();
        c.advance(CONTROL_TTL_MS);
        expect(await cache.check(manifest)).toBe("control-unavailable");
      }
    });

    test("a refusal is never cached: the next call reads again", async () => {
      const c = clock();
      const r = reader([new Error("kv down"), valid]);
      const cache = new ControlCache(r.read, c.now, CONTROL_TTL_MS);
      expect(await cache.check(manifest)).toBe("control-unavailable");
      expect(await cache.check(manifest)).toBeNull();
      expect(r.calls.n).toBe(2);
    });

    test("a rollback to an older version's snapshot is checked against today's state", async () => {
      const older = {
        revision: "c".repeat(40),
        bundle: { logicalDigest: "d".repeat(64) },
        corpusPolicy: { version: 1 },
      } as Manifest;
      const cache = new ControlCache(
        reader([{ ...valid, revokedRevisions: ["c".repeat(40)] }]).read,
      );
      expect(await cache.check(older)).toBe("revoked");
      expect(await cache.check(manifest)).toBeNull();
      const raised = new ControlCache(reader([{ ...valid, minimumPolicyVersion: 2 }]).read);
      expect(await raised.check(older)).toBe("revoked");
    });

    test("this host's added delay stays at the platform minimum", () => {
      expect(KV_CACHE_TTL_S).toBe(30);
      expect(CONTROL_TTL_MS).toBe(30_000);
    });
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
