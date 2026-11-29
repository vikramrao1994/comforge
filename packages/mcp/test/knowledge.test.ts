import { afterEach, describe, expect, test } from "bun:test";
import { KNOWLEDGE_TOOLS } from "../src/contracts.ts";
import type {
  AuditEvent,
  KnowledgeHost,
  KnowledgeSource,
  RemoteHost,
  RemoteRepositoryBinding,
} from "../src/host.ts";
import { connect, createWorld, principal, type World } from "./harness.ts";

// The knowledge tools against synthetic sources: what is listed, which source a call reaches,
// what a refusal reveals, and how a source's failures are reported. The real package is
// exercised through the same tools in tests/mcp/knowledgeTools.test.ts.

let world: World;
afterEach(() => world?.dispose());

const GADGETS: RemoteRepositoryBinding = { id: "gadgets", owner: "acme", name: "gadgets" };
/** Knowledge never asks the checkout-free host for a configuration or a credential. */
const REMOTE: RemoteHost = {
  trustedConfig: () => {
    throw new Error("knowledge must not read the remote configuration");
  },
  credentials: () => {
    throw new Error("knowledge must not read a credential");
  },
};

const freshness = { status: "current", indexedHead: "a".repeat(40) };
const source = (label: string, calls: unknown[] = []): KnowledgeSource => ({
  search: async (input) => {
    calls.push({ label, op: "search", input });
    return { kind: "search", freshness, results: [{ path: `${label}.md` }], truncated: false };
  },
  get: async (input) => {
    calls.push({ label, op: "get", input });
    return { kind: "get", status: "ok", freshness, document: { path: `${label}.md` } };
  },
  status: async () => ({ kind: "status", source: "index", freshness, documents: 1 }),
});
const hostOf = (sources: Record<string, KnowledgeSource | undefined>): KnowledgeHost => ({
  source: (repository) => sources[repository.id],
});

const server = (
  knowledge: KnowledgeHost | undefined,
  options: {
    who?: ReturnType<typeof principal>;
    transport?: "stdio" | "http";
    audit?: (e: AuditEvent) => void;
  } = {},
) =>
  connect({
    repositories: [world.binding],
    remoteRepositories: [GADGETS],
    remote: REMOTE,
    host: world.host(options.audit ? { audit: options.audit } : {}),
    principal: options.who ?? principal(["read-only"]),
    transport: options.transport ?? "stdio",
    ...(knowledge ? { knowledge } : {}),
  });
const listed = async (s: Awaited<ReturnType<typeof server>>) =>
  (await s.client.listTools()).tools.map((t) => t.name).filter((n) => n.includes("knowledge"));

describe("knowledge tools are listed only where a source is served", () => {
  test("no host, no tools; a call is refused as an unknown tool", async () => {
    world = createWorld();
    const s = await server(undefined);
    expect(await listed(s)).toEqual([]);
    const r = await s.call("comforge_knowledge_search", { repository: "widgets", query: "x" });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain("widgets.md");
    await s.close();
  });

  test("a host with a source for one repository lists the three tools and names that repository", async () => {
    world = createWorld();
    const s = await server(hostOf({ gadgets: source("gadgets") }));
    expect((await listed(s)).sort()).toEqual([...KNOWLEDGE_TOOLS].sort());
    const caps = await s.call("comforge_capabilities");
    expect(caps.body.data.knowledge.repositories).toEqual(["gadgets"]);
    expect(caps.body.data.knowledge.tools).toEqual([...KNOWLEDGE_TOOLS]);
    await s.close();
  });

  test("a principal sees the tools only when one of its own repositories is served", async () => {
    world = createWorld();
    const knowledge = hostOf({ gadgets: source("gadgets") });
    const outsider = await server(knowledge, { who: principal(["read-only"], ["widgets"]) });
    expect(await listed(outsider)).toEqual([]);
    expect((await outsider.call("comforge_capabilities")).body.data.knowledge).toBeUndefined();
    await outsider.close();
    const insider = await server(knowledge, { who: principal(["read-only"], ["gadgets"]) });
    expect((await listed(insider)).length).toBe(3);
    await insider.close();
  });

  test("the host is never asked about a repository outside the principal's allowlist", async () => {
    world = createWorld();
    const asked: string[] = [];
    const knowledge: KnowledgeHost = {
      source: (repository) => {
        asked.push(repository.id);
        return source(repository.id);
      },
    };
    const s = await server(knowledge, { who: principal(["read-only"], ["widgets"]) });
    await s.call("comforge_knowledge_search", { repository: "gadgets", query: "x" });
    expect(new Set(asked)).toEqual(new Set(["widgets"]));
    await s.close();
  });

  test("every profile may read; the tools are read-only and never executing", async () => {
    world = createWorld();
    for (const profile of ["read-only", "reviewer", "executor", "publisher"] as const) {
      const s = await server(hostOf({ widgets: source("widgets") }), {
        who: principal([profile]),
        transport: "http",
      });
      const tools = (await s.client.listTools()).tools.filter((t) => t.name.includes("knowledge"));
      expect(tools.length).toBe(3);
      for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true);
      await s.close();
    }
  });
});

describe("a call reaches exactly the named repository's source", () => {
  test("search, get and status answer from their own repository, checkout-backed or checkout-free", async () => {
    world = createWorld();
    const calls: { label: string; op: string; input: Record<string, unknown> }[] = [];
    const s = await server(
      hostOf({
        widgets: source("widgets", calls),
        gadgets: source("gadgets", calls),
      }),
    );
    const a = await s.call("comforge_knowledge_search", { repository: "widgets", query: "alpha" });
    const b = await s.call("comforge_knowledge_search", { repository: "gadgets", query: "alpha" });
    expect(a.body.data.results).toEqual([{ path: "widgets.md" }]);
    expect(b.body.data.results).toEqual([{ path: "gadgets.md" }]);
    expect(a.body.data.repository).toBe("widgets");
    expect(a.body.data.untrusted).toBe(true);
    expect(a.body.summary).toContain("current");
    const got = await s.call("comforge_knowledge_get", { repository: "gadgets", ticket: "DEMO-1" });
    expect(got.body.data.document.path).toBe("gadgets.md");
    const status = await s.call("comforge_knowledge_status", { repository: "gadgets" });
    expect(status.body.data.documents).toBe(1);
    expect(calls.map((c) => c.label)).toEqual(["widgets", "gadgets", "gadgets"]);
    // The source receives the request without the routing field, with the contract's defaults.
    expect(calls[0]?.input).toEqual({
      query: "alpha",
      includeArchive: false,
      limit: 8,
      sectionsPerDocument: 1,
    });
    expect(calls[2]?.input).toEqual({ ticket: "DEMO-1", mode: "outline", maxBytes: 20_000 });
    await s.close();
  });

  test("a document that is not found is an answer with exit 1, not an error", async () => {
    world = createWorld();
    const s = await server(
      hostOf({
        widgets: {
          ...source("widgets"),
          get: async () => ({ kind: "get", status: "not_found", freshness, note: "none" }),
        },
      }),
    );
    const r = await s.call("comforge_knowledge_get", { repository: "widgets", ticket: "NOPE-1" });
    expect(r.isError).toBe(false);
    expect(r.body.exit).toBe(1);
    await s.close();
  });
});

describe("an unserved repository reveals nothing", () => {
  test("unknown id, another principal's repository, no source and a failing host are one refusal", async () => {
    world = createWorld();
    const knowledge: KnowledgeHost = {
      source: (repository) => {
        if (repository.id === "gadgets") throw new Error("/srv/secret/gadgets.sqlite is locked");
        return repository.id === "widgets" ? source("widgets") : undefined;
      },
    };
    const refusal = async (who: ReturnType<typeof principal>, repository: string) => {
      const s = await server(knowledge, { who });
      const r = await s.call("comforge_knowledge_search", { repository, query: "alpha" });
      await s.close();
      expect(r.isError).toBe(true);
      return JSON.stringify(r.body).split(repository).join("<id>");
    };
    const all = principal(["read-only"]);
    const unknown = await refusal(all, "nowhere");
    expect(unknown).toContain("repository-not-served");
    expect(unknown).not.toContain("secret");
    // A failing host for a configured repository.
    expect(await refusal(all, "gadgets")).toBe(unknown);
    // A configured, served repository that is not this principal's.
    expect(await refusal(principal(["read-only"], ["gadgets", "widgets"]), "nowhere")).toBe(
      unknown,
    );
    const narrowed = principal(["read-only"], ["widgets"]);
    expect(await refusal(narrowed, "gadgets")).toBe(unknown);
    // The same for get and status.
    const s = await server(knowledge, { who: narrowed });
    for (const [tool, args] of [
      ["comforge_knowledge_get", { ticket: "DEMO-1" }],
      ["comforge_knowledge_status", {}],
    ] as const) {
      const r = await s.call(tool, { repository: "gadgets", ...args });
      expect(r.body.code).toBe("repository-not-served");
      expect(r.body.detail).toEqual({ repository: "gadgets" });
    }
    await s.close();
  });

  test("a host that returns something that is not a source serves nothing", async () => {
    world = createWorld();
    const s = await server({ source: () => ({ search: "no" }) as never });
    expect(await listed(s)).toEqual([]);
    await s.close();
  });
});

describe("requests are strict and bounded before a source is reached", () => {
  test("unknown fields, escaping paths and out-of-range limits never reach the source", async () => {
    world = createWorld();
    const calls: unknown[] = [];
    const s = await server(hostOf({ widgets: source("widgets", calls) }));
    for (const [tool, args] of [
      ["comforge_knowledge_search", { query: "x", root: "/etc" }],
      ["comforge_knowledge_search", { query: "x", limit: 21 }],
      ["comforge_knowledge_search", { query: "x".repeat(501) }],
      ["comforge_knowledge_search", { query: "x", indexFile: "/tmp/other.sqlite" }],
      ["comforge_knowledge_get", { path: "../outside.md" }],
      ["comforge_knowledge_get", { path: "/etc/passwd.md" }],
      ["comforge_knowledge_get", { ticket: "DEMO-1", maxBytes: 40_001 }],
      ["comforge_knowledge_status", { allowStale: true }],
    ] as const) {
      const r = await s.call(tool, { repository: "widgets", ...args });
      expect(`${tool}:${r.isError}`).toBe(`${tool}:true`);
    }
    expect(calls).toEqual([]);
    await s.close();
  });
});

describe("a source's failures are closed codes without its message", () => {
  const failing = (error: unknown): KnowledgeHost =>
    hostOf({
      widgets: {
        ...source("widgets"),
        search: async () => {
          throw error;
        },
      },
    });
  const named = (name: string, extra: Record<string, unknown>) =>
    Object.assign(new Error("/srv/host/index.sqlite: leaked detail"), { name, ...extra });
  const search = async (knowledge: KnowledgeHost) => {
    const s = await server(knowledge);
    const r = await s.call("comforge_knowledge_search", { repository: "widgets", query: "x" });
    await s.close();
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain("leaked");
    expect(JSON.stringify(r.body)).not.toContain("/srv/host");
    return r.body;
  };

  test("busy is retryable, stale is refused, everything else is unavailable with its reason", async () => {
    world = createWorld();
    const busy = await search(failing(named("KnowledgeError", { code: "index-busy" })));
    expect([busy.code, busy.retryable]).toEqual(["index-busy", true]);
    const stale = await search(failing(named("KnowledgeError", { code: "index-stale" })));
    expect([stale.code, stale.retryable]).toEqual(["index-stale", false]);
    const old = await search(failing(named("KnowledgeError", { code: "sqlite-too-old" })));
    expect([old.code, old.detail.reason]).toEqual(["index-unavailable", "sqlite-too-old"]);
    const bundle = await search(
      failing(
        named("KnowledgeBundleUnavailableError", {
          health: "rejected",
          refusal: "content-digest-mismatch",
        }),
      ),
    );
    expect([bundle.code, bundle.detail.reason]).toEqual([
      "index-unavailable",
      "content-digest-mismatch",
    ]);
    const git = await search(failing(named("GitUnavailableError", {})));
    expect([git.code, git.detail.reason]).toEqual(["index-unavailable", "git-unavailable"]);
  });

  test("a contract violation is a usage refusal; an unexpected failure says nothing", async () => {
    world = createWorld();
    const usage = await search(
      failing(named("ZodError", { issues: [{ path: ["sections"], message: "needs an entry" }] })),
    );
    expect([usage.code, usage.exit]).toEqual(["usage", 2]);
    expect(usage.detail.issues).toEqual([{ path: "sections", message: "needs an entry" }]);
    const internal = await search(failing(new Error("leaked detail")));
    expect(internal.code).toBe("internal");
  });

  test("an answer that is not an object, or larger than one result may carry, is refused", async () => {
    world = createWorld();
    const answer = (value: unknown) =>
      hostOf({ widgets: { ...source("widgets"), search: async () => value } });
    expect((await search(answer("text"))).detail.reason).toBe("malformed-answer");
    const large = await search(answer({ kind: "search", results: ["y".repeat(60_000)] }));
    expect(large.code).toBe("result-too-large");
    expect(large.hint).toContain("maxBytes");
  });
});

describe("audit and transport", () => {
  test("each call is audited with its repository and outcome, never its query", async () => {
    world = createWorld();
    const events: AuditEvent[] = [];
    const s = await server(hostOf({ widgets: source("widgets") }), {
      audit: (e) => events.push(e),
    });
    await s.call("comforge_knowledge_search", { repository: "widgets", query: "needle" });
    await s.call("comforge_knowledge_search", { repository: "gadgets", query: "needle" });
    await s.close();
    expect(events.map((e) => [e.tool, e.repository, e.outcome, e.code])).toEqual([
      ["comforge_knowledge_search", "widgets", "ok", null],
      ["comforge_knowledge_search", "gadgets", "refused", "repository-not-served"],
    ]);
    expect(JSON.stringify(events)).not.toContain("needle");
  });

  test("over HTTP a checkout's host path never appears in an answer", async () => {
    world = createWorld();
    const s = await server(
      hostOf({
        widgets: {
          ...source("widgets"),
          status: async () => ({
            kind: "status",
            freshness: { status: "stale", error: `fatal: ${world.primary}/.git is damaged` },
          }),
        },
      }),
      { transport: "http" },
    );
    const r = await s.call("comforge_knowledge_status", { repository: "widgets" });
    expect(r.isError).toBe(false);
    expect(JSON.stringify(r.body)).not.toContain(world.primary);
    expect(r.body.data.freshness.error).toContain("<host>");
    await s.close();
  });
});
