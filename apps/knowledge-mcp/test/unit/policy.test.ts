import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { answerFrom } from "../../src/answer.ts";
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
import {
  FAILURE_TTL_MS,
  type FreshnessLog,
  MAX_BACKOFF_MS,
  referenceReader,
  SUCCESS_TTL_MS,
} from "../../src/freshness.ts";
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

  test("a 2025-era batch is charged per message, against the rate and the concurrency bound", () => {
    const l = new LimiterState();
    const batch = l.acquire(1_000, LIMITS.maxConcurrent);
    expect(batch.ok).toBe(true);
    expect(l.inFlight()).toBe(LIMITS.maxConcurrent);
    expect(l.acquire(1_000)).toMatchObject({ ok: false, reason: "concurrency" });
    if (batch.ok) l.release(batch.lease);
    expect(l.inFlight()).toBe(0);
    // A batch larger than the concurrency bound is refused before anything runs.
    expect(l.acquire(1_000, LIMITS.maxConcurrent + 1)).toMatchObject({
      ok: false,
      reason: "concurrency",
    });
    // Each message counts against the minute: no batch spends past the window.
    const r = new LimiterState();
    for (let i = 0; i < LIMITS.requestsPerMinute - 2; i += 1) {
      const a = r.acquire(1_000);
      if (a.ok) r.release(a.lease);
    }
    expect(r.acquire(1_000, 3)).toMatchObject({ ok: false, reason: "rate" });
    expect(r.acquire(1_000, 2).ok).toBe(true);
  });

  test("a weight that is not a positive whole number counts as one message", () => {
    for (const weight of [0, -3, 1.5, Number.NaN]) {
      const l = new LimiterState();
      const a = l.acquire(1_000, weight);
      expect({ weight, ok: a.ok, inFlight: l.inFlight() }).toEqual({
        weight,
        ok: true,
        inFlight: 1,
      });
    }
  });
});

describe("the rebuilt answer", () => {
  const served = (status: number) =>
    new Response(null, { status, headers: { "cache-control": "private, no-store" } });

  test("a null body status or an empty answer is sent without a body, never as a 500", async () => {
    for (const status of [202, 204, 205, 304]) {
      const r = answerFrom(new ArrayBuffer(0), served(status));
      expect({ status: r.status, body: r.body, cache: r.headers.get("cache-control") }).toEqual({
        status,
        body: null,
        cache: "private, no-store",
      });
    }
    // Bytes a null body status should not carry are dropped rather than thrown on.
    expect(answerFrom(new TextEncoder().encode("x").buffer, served(204)).body).toBeNull();
  });

  test("an answer with content keeps its bytes, status and headers", async () => {
    const bytes = new TextEncoder().encode('{"jsonrpc":"2.0","id":1,"result":{}}').buffer;
    const r = answerFrom(bytes, new Response("ignored", { status: 200, headers: { "x-a": "1" } }));
    expect([r.status, r.headers.get("x-a"), await r.text()]).toEqual([
      200,
      "1",
      '{"jsonrpc":"2.0","id":1,"result":{}}',
    ]);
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
  const other = "d".repeat(40);
  const TOKEN = "test-token-value-never-logged";
  type Answer = () => Response | Promise<Response>;

  /** A scripted GitHub: each lookup takes the next answer; every request is recorded. */
  function harness(answers: Answer[], token?: string) {
    let clock = 1_000_000;
    const requests: { url: string; auth: string | null }[] = [];
    const logs: FreshnessLog[] = [];
    const reader = referenceReader(token ? { GITHUB_READ_TOKEN: token } : {}, "o/n", {
      fetch: (async (url: string, init: RequestInit) => {
        requests.push({ url, auth: new Headers(init.headers).get("authorization") });
        const next = answers.shift();
        if (!next) throw new Error("unexpected lookup");
        return next();
      }) as never,
      now: () => clock,
      log: (r) => logs.push(r),
    });
    return {
      reader,
      requests,
      logs,
      clock: () => clock,
      advance: (ms: number) => {
        clock += ms;
      },
    };
  }
  /** GitHub's documented primary rate-limit answer: 403 with x-ratelimit-remaining 0. */
  const limited = (resetEpochS: number) =>
    new Response("{}", {
      status: 403,
      headers: {
        "x-ratelimit-limit": "60",
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(resetEpochS),
      },
    });

  test("a verified head is reused for its minute, then read again", async () => {
    const h = harness([() => new Response(head), () => new Response(other)]);
    expect(await h.reader.read()).toEqual({ referenceHead: head });
    h.advance(SUCCESS_TTL_MS - 1);
    expect(await h.reader.read()).toEqual({ referenceHead: head });
    expect(h.requests).toHaveLength(1);
    h.advance(1);
    expect(await h.reader.read()).toEqual({ referenceHead: other });
    expect(h.requests).toHaveLength(2);
    expect(h.requests[0]?.url).toBe("https://api.github.com/repos/o/n/commits/main");
    expect(h.logs.map((l) => l.reason)).toEqual(["ok", "ok"]);
  });

  test("every failure is unknown (null) with a closed reason code, never current", async () => {
    const cases: [Answer, string, number | null][] = [
      [() => limited(2_000), "rate_limited", 403],
      [
        () => new Response("", { status: 429, headers: { "retry-after": "30" } }),
        "rate_limited",
        429,
      ],
      [() => new Response("", { status: 401 }), "unauthorized", 401],
      [() => new Response("", { status: 403 }), "forbidden", 403],
      [() => new Response("", { status: 404 }), "not_found", 404],
      [() => new Response("", { status: 502 }), "upstream_error", 502],
      [() => new Response("", { status: 418 }), "http_error", 418],
      [() => new Response("<html>"), "invalid_response", 200],
      [() => new Response(""), "invalid_response", 200],
      [() => new Response(`${head.slice(0, 39)}g`), "invalid_response", 200],
      [
        () => {
          throw Object.assign(new Error("t"), { name: "TimeoutError" });
        },
        "timeout",
        null,
      ],
      [
        () => {
          throw new TypeError("network");
        },
        "network_error",
        null,
      ],
    ];
    for (const [answer, reason, status] of cases) {
      const h = harness([answer]);
      expect(await h.reader.read()).toEqual({ referenceHead: null });
      expect(h.logs).toHaveLength(1);
      expect(h.logs[0]).toMatchObject({ type: "knowledge-freshness", reason, status });
    }
  });

  test("after a verified head, a failed refresh never serves the old head", async () => {
    const h = harness([() => new Response(head), () => new Response("", { status: 503 })]);
    expect(await h.reader.read()).toEqual({ referenceHead: head });
    h.advance(SUCCESS_TTL_MS);
    expect(await h.reader.read()).toEqual({ referenceHead: null });
  });

  test("failures back off exponentially up to the bound, then recover to a verified head", async () => {
    const answers: Answer[] = [];
    for (let i = 0; i < 8; i += 1) answers.push(() => new Response("", { status: 500 }));
    answers.push(() => new Response(head));
    const h = harness(answers);
    const reuse: number[] = [];
    const heads: (string | null)[] = [];
    for (let i = 0; i < 9; i += 1) {
      const before = h.requests.length;
      heads.push((await h.reader.read()).referenceHead);
      expect(h.requests.length).toBe(before + 1);
      const last = h.logs.at(-1) as FreshnessLog;
      reuse.push(last.reuseMs);
      // Inside the reuse window nothing reaches GitHub.
      h.advance(last.reuseMs - 1);
      await h.reader.read();
      expect(h.requests.length).toBe(before + 1);
      h.advance(1);
    }
    expect(reuse).toEqual([
      FAILURE_TTL_MS,
      FAILURE_TTL_MS * 2,
      FAILURE_TTL_MS * 4,
      FAILURE_TTL_MS * 8,
      FAILURE_TTL_MS * 16,
      MAX_BACKOFF_MS,
      MAX_BACKOFF_MS,
      MAX_BACKOFF_MS,
      SUCCESS_TTL_MS,
    ]);
    expect(h.logs.at(-1)).toMatchObject({ reason: "ok", consecutiveFailures: 0 });
    expect(heads).toEqual([...Array.from({ length: 8 }, () => null), head]);
  });

  test("a rate limit waits for GitHub's reset, bounded, then recovers", async () => {
    const start = 1_000_000;
    const h = harness([() => limited(Math.floor(start / 1000) + 120), () => new Response(head)]);
    expect(await h.reader.read()).toEqual({ referenceHead: null });
    const first = h.logs[0] as FreshnessLog;
    expect(first).toMatchObject({ reason: "rate_limited", rateLimit: 60, rateRemaining: 0 });
    expect(first.reuseMs).toBe(120_000);
    h.advance(first.reuseMs - 1);
    expect(await h.reader.read()).toEqual({ referenceHead: null });
    expect(h.requests).toHaveLength(1);
    h.advance(1);
    expect(await h.reader.read()).toEqual({ referenceHead: head });

    const far = harness([() => limited(Math.floor(start / 1000) + 86_400)]);
    await far.reader.read();
    expect(far.logs[0]?.reuseMs).toBe(MAX_BACKOFF_MS);
  });

  test("concurrent reads share one lookup", async () => {
    let release: (r: Response) => void = () => {};
    const h = harness([
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    ]);
    const reads = Promise.all(Array.from({ length: 25 }, () => h.reader.read()));
    await Promise.resolve();
    release(new Response(head));
    expect(await reads).toEqual(Array.from({ length: 25 }, () => ({ referenceHead: head })));
    expect(h.requests).toHaveLength(1);
  });

  test("the token is sent only when configured, and never logged", async () => {
    const anonymous = harness([() => new Response(head)]);
    await anonymous.reader.read();
    expect(anonymous.requests[0]?.auth).toBeNull();
    expect(anonymous.logs[0]?.token).toBe("absent");

    const authed = harness([() => new Response("", { status: 401 })], TOKEN);
    expect(await authed.reader.read()).toEqual({ referenceHead: null });
    expect(authed.requests[0]?.auth).toBe(`Bearer ${TOKEN}`);
    expect(authed.logs[0]).toMatchObject({ token: "present", reason: "unauthorized" });
    expect(JSON.stringify(authed.logs)).not.toContain(TOKEN);
  });

  test("the log record has a closed set of keys and never a body", async () => {
    const body = "body-text-that-must-not-leak";
    const h = harness([() => new Response(body, { status: 500 })]);
    await h.reader.read();
    expect(Object.keys(h.logs[0] ?? {}).sort()).toEqual(
      [
        "consecutiveFailures",
        "durationMs",
        "rateLimit",
        "rateRemaining",
        "reason",
        "reuseMs",
        "status",
        "token",
        "type",
      ].sort(),
    );
    expect(JSON.stringify(h.logs)).not.toContain(body);
  });

  test("a throwing log sink never changes the answer", async () => {
    const reader = referenceReader({}, "o/n", {
      fetch: (async () => new Response(head)) as never,
      log: () => {
        throw new Error("sink");
      },
    });
    expect(await reader.read()).toEqual({ referenceHead: head });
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
