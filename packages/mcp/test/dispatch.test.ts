import { afterEach, describe, expect, test } from "bun:test";
import { DISPATCH_TOOLS } from "../src/contracts.ts";
import { statusUri } from "../src/dispatchResources.ts";
import type {
  DispatchFeed,
  DispatchHost,
  RemoteHost,
  RemoteRepositoryBinding,
} from "../src/host.ts";
import { connect, createWorld, principal, type World } from "./harness.ts";

// The dispatch monitoring tools and resource against synthetic feeds: what is listed, which
// feed a call reaches, what a refusal reveals, and how subscriptions behave per transport. A
// real receiver's store is exercised through the same tools in tests/mcp/dispatchMonitoring.

let world: World;
afterEach(() => world?.dispose());

const GADGETS: RemoteRepositoryBinding = { id: "gadgets", owner: "acme", name: "gadgets" };
const REMOTE: RemoteHost = {
  trustedConfig: () => {
    throw new Error("dispatch must not read the remote configuration");
  },
  credentials: () => {
    throw new Error("dispatch must not read a credential");
  },
};

function feed(
  label: string,
  state: { version: number; calls: unknown[] } = { version: 1, calls: [] },
) {
  const job = {
    jobId: `job-${"c".repeat(32)}`,
    ticket: `${label.toUpperCase()}-1`,
    state: "completed",
    verification: "passed",
    published: true,
    ci: null,
  };
  const f: DispatchFeed = {
    status: () => ({
      repository: label,
      heartbeat: { state: "fresh", ageSeconds: 4, at: "2026-12-16T10:00:00.000Z" },
      jobs: { total: 1, byState: { completed: 1 } },
    }),
    jobs: (o) => {
      state.calls.push({ op: "jobs", o });
      return { jobs: [job], total: 1, nextOffset: null };
    },
    job: (id, o) => {
      state.calls.push({ op: "job", id, o });
      return id === job.jobId ? { job, events: [] } : null;
    },
    events: (o) => {
      state.calls.push({ op: "events", o });
      return o.after !== undefined && o.after < 5
        ? { events: [], nextCursor: 9, more: false, gap: { from: (o.after ?? 0) + 1, to: 4 } }
        : { events: [], nextCursor: o.after ?? null, more: false, gap: null };
    },
    version: () => String(state.version),
  };
  return f;
}
const hostOf = (feeds: Record<string, DispatchFeed | undefined>): DispatchHost => ({
  feed: (repository) => feeds[repository.id],
});

const server = (
  dispatch: DispatchHost | undefined,
  options: {
    who?: ReturnType<typeof principal>;
    transport?: "stdio" | "http";
    era?: "legacy" | "modern";
  } = {},
) =>
  connect(
    {
      repositories: [world.binding],
      remoteRepositories: [GADGETS],
      remote: REMOTE,
      host: world.host(),
      principal: options.who ?? principal(["read-only"]),
      transport: options.transport ?? "stdio",
      ...(dispatch ? { dispatch } : {}),
    },
    options.era,
  );
const listed = async (s: Awaited<ReturnType<typeof server>>) =>
  (await s.client.listTools()).tools.map((t) => t.name).filter((n) => n.includes("dispatch"));

describe("dispatch tools are listed only where a feed is served", () => {
  test("no host: no tools and no resource", async () => {
    world = createWorld();
    const s = await server(undefined);
    expect(await listed(s)).toEqual([]);
    expect(s.client.getServerCapabilities()?.resources).toBeUndefined();
    await s.close();
  });

  test("a feed for a checkout-free repository lists the four reads for every profile", async () => {
    world = createWorld();
    const s = await server(hostOf({ gadgets: feed("gadgets") }));
    expect((await listed(s)).sort()).toEqual([...DISPATCH_TOOLS].sort());
    const status = await s.call("comforge_dispatch_status", { repository: "gadgets" });
    expect(status.isError).toBe(false);
    expect(status.body.summary).toBe("dispatcher fresh (4s ago); 1 jobs");
    expect(status.body.data).toMatchObject({ repository: "gadgets", reportedBy: "dispatcher" });
    const caps = await s.call("comforge_capabilities");
    expect(caps.body.data.dispatch).toMatchObject({ repositories: ["gadgets"] });
    await s.close();
  });

  test("the monitoring tool set lists exactly the dispatch reads", async () => {
    world = createWorld();
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["executor"]),
      transport: "stdio",
      toolset: "monitoring",
      dispatch: hostOf({ widgets: feed("widgets") }),
    });
    expect((await s.client.listTools()).tools.map((t) => t.name).sort()).toEqual(
      ["comforge_capabilities", ...DISPATCH_TOOLS].sort(),
    );
    await s.close();
  });
});

describe("scope: one repository per call, never another's", () => {
  test("another principal's repository and an unknown id are one refusal; that feed is never asked", async () => {
    world = createWorld();
    const calls: unknown[] = [];
    const s = await server(
      hostOf({ gadgets: feed("gadgets", { version: 1, calls }), widgets: feed("widgets") }),
      { who: principal(["read-only"], ["widgets"]) },
    );
    for (const repository of ["gadgets", "nope"]) {
      const r = await s.call("comforge_dispatch_jobs", { repository });
      expect(r.isError).toBe(true);
      expect(r.body.code).toBe("repository-not-served");
    }
    expect(calls).toEqual([]);
    await s.close();
  });

  test("a repository without a feed is the same refusal", async () => {
    world = createWorld();
    const s = await server(hostOf({ widgets: feed("widgets") }));
    const r = await s.call("comforge_dispatch_status", { repository: "gadgets" });
    expect(r.body.code).toBe("repository-not-served");
    await s.close();
  });

  test("each repository's call reaches its own feed only", async () => {
    world = createWorld();
    const a = { version: 1, calls: [] as unknown[] };
    const b = { version: 1, calls: [] as unknown[] };
    const s = await server(hostOf({ gadgets: feed("gadgets", a), widgets: feed("widgets", b) }));
    await s.call("comforge_dispatch_jobs", { repository: "widgets", state: "completed" });
    expect(a.calls).toEqual([]);
    expect(b.calls).toEqual([{ op: "jobs", o: { state: "completed", offset: 0, limit: 10 } }]);
    await s.close();
  });

  test("inputs are strict: no path, URL or unknown field reaches a feed", async () => {
    world = createWorld();
    const s = await server(hostOf({ gadgets: feed("gadgets") }));
    for (const args of [
      { repository: "gadgets", directory: "/tmp" },
      { repository: "gadgets", job: "../../etc/passwd" },
      { repository: "gadgets", types: ["https://evil.example"] },
    ]) {
      const tool = "job" in args ? "comforge_dispatch_job" : "comforge_dispatch_events";
      expect((await s.call(tool, args)).isError).toBe(true);
    }
    await s.close();
  });
});

describe("reads", () => {
  test("a job not in the feed is not-found; one in it reports verification, publication and CI apart", async () => {
    world = createWorld();
    const s = await server(hostOf({ gadgets: feed("gadgets") }));
    const missing = await s.call("comforge_dispatch_job", {
      repository: "gadgets",
      job: `job-${"d".repeat(32)}`,
    });
    expect(missing.body.code).toBe("not-found");
    const found = await s.call("comforge_dispatch_job", {
      repository: "gadgets",
      job: `job-${"c".repeat(32)}`,
    });
    expect(found.body.data.job).toMatchObject({
      verification: "passed",
      published: true,
      ci: null,
    });
    await s.close();
  });

  test("a cursor behind retention is answered with the gap, in the summary too", async () => {
    world = createWorld();
    const s = await server(hostOf({ gadgets: feed("gadgets") }));
    const r = await s.call("comforge_dispatch_events", { repository: "gadgets", after: 2 });
    expect(r.body.data.gap).toEqual({ from: 3, to: 4 });
    expect(r.body.summary).toContain("events 3 to 4 were dropped by retention");
    await s.close();
  });

  test("issue #175: order newest reads the feed's tail and keeps the replay cursor separate", async () => {
    world = createWorld();
    const calls: unknown[] = [];
    const tailing: DispatchFeed = {
      ...feed("gadgets"),
      tail: (o) => {
        calls.push(o);
        return { events: [{ seq: 9 }, { seq: 8 }], resumeAfter: 9 };
      },
    };
    const s = await server(hostOf({ gadgets: tailing }));
    const r = await s.call("comforge_dispatch_events", {
      repository: "gadgets",
      order: "newest",
      pageSize: 2,
    });
    expect(r.isError).toBe(false);
    expect(r.body.data.events).toEqual([{ seq: 9 }, { seq: 8 }]);
    expect(r.body.data.resumeAfter).toBe(9);
    expect(calls).toEqual([{ limit: 2 }]);
    expect(r.body.summary).toContain("newest first");
    // A cursor is oldest-first replay only: the two are never combined.
    const both = await s.call("comforge_dispatch_events", {
      repository: "gadgets",
      order: "newest",
      after: 3,
    });
    expect(both.isError).toBe(true);
    await s.close();
  });

  test("issue #175 review: lifecycle events can be selected, and a newest page shrinks to fit", async () => {
    world = createWorld();
    const limits: number[] = [];
    const big: DispatchFeed = {
      ...feed("gadgets"),
      tail: (o) => {
        limits.push(o.limit ?? 0);
        const n = o.limit ?? 20;
        return {
          events: Array.from({ length: n }, (_, i) => ({ seq: n - i, pad: "x".repeat(900) })),
          resumeAfter: n,
        };
      },
    };
    const s = await server(hostOf({ gadgets: big }));
    const r = await s.call("comforge_dispatch_events", {
      repository: "gadgets",
      order: "newest",
      pageSize: 100,
      types: ["io.comforge.lifecycle.recorded.v1"],
    });
    expect(r.isError).toBe(false);
    expect(limits).toEqual([100, 50, 25]);
    expect(r.body.data.pageSize).toBe(25);
    await s.close();
  });

  test("issue #175: a feed without a tail says so, never reorders a page itself", async () => {
    world = createWorld();
    const s = await server(hostOf({ gadgets: feed("gadgets") }));
    const r = await s.call("comforge_dispatch_events", { repository: "gadgets", order: "newest" });
    expect(r.isError).toBe(true);
    expect(r.body.code).toBe("feed-unavailable");
    expect(JSON.stringify(r.body)).toContain("tail-unsupported");
    await s.close();
  });

  test("revision 2, R7: a job's request detail is returned still sealed; a feed without the query says so", async () => {
    world = createWorld();
    const sealed = { alg: "x25519-hkdf-sha256-aes-256-gcm", ciphertext: "opaque" };
    const job = `job-${"a".repeat(32)}`;
    const withDetail: DispatchFeed = {
      ...feed("gadgets"),
      interventionDetail: (id: string) =>
        id === job
          ? { state: "available", requestId: `req-${"b".repeat(32)}`, event: { data: { sealed } } }
          : { state: "missing", requestId: null, event: null },
    };
    const s = await server(hostOf({ gadgets: withDetail }));
    const r = await s.call("comforge_dispatch_intervention", { repository: "gadgets", job });
    expect(r.isError).toBe(false);
    expect(r.body.data).toMatchObject({ state: "available", event: { data: { sealed } } });
    const other = await s.call("comforge_dispatch_intervention", {
      repository: "gadgets",
      job: `job-${"c".repeat(32)}`,
    });
    expect(other.body.data.state).toBe("missing");
    await s.close();
    const old = await server(hostOf({ gadgets: feed("gadgets") }));
    const refused = await old.call("comforge_dispatch_intervention", {
      repository: "gadgets",
      job,
    });
    expect([refused.isError, refused.body.code]).toEqual([true, "feed-unavailable"]);
    expect(JSON.stringify(refused.body)).toContain("intervention-unsupported");
    await old.close();
  });

  test("a page too large for one result is read again smaller, never refused", async () => {
    world = createWorld();
    const limits: number[] = [];
    const big: DispatchFeed = {
      ...feed("gadgets"),
      events: (o) => {
        limits.push(o.limit ?? 0);
        const n = o.limit ?? 50;
        return {
          events: Array.from({ length: n }, (_, i) => ({ seq: i + 1, pad: "x".repeat(900) })),
          nextCursor: n,
          more: true,
          gap: null,
        };
      },
    };
    const s = await server(hostOf({ gadgets: big }));
    const r = await s.call("comforge_dispatch_events", { repository: "gadgets", pageSize: 100 });
    expect(r.isError).toBe(false);
    expect(limits).toEqual([100, 50, 25]);
    expect(r.body.data.pageSize).toBe(25);
    expect(r.body.data.nextCursor).toBe(25);
    expect(r.body.summary).toContain("page reduced to 25");
    await s.close();
  });

  test("a feed that throws is feed-unavailable, and its message never reaches the caller", async () => {
    world = createWorld();
    // A host path, built at run time: the error a store might raise.
    const hostPath = ["", "srv", "receiver-store", "state.json"].join("/");
    const broken: DispatchFeed = {
      ...feed("gadgets"),
      status: () => {
        throw new Error(`EACCES: ${hostPath}`);
      },
    };
    const s = await server(hostOf({ gadgets: broken }));
    const r = await s.call("comforge_dispatch_status", { repository: "gadgets" });
    expect(r.body.code).toBe("feed-unavailable");
    expect(r.text).not.toContain(hostPath);
    await s.close();
  });
});

describe("the status resource and subscriptions", () => {
  test("over stdio the resource is subscribable and an update is sent when the feed changes", async () => {
    world = createWorld();
    const state = { version: 1, calls: [] as unknown[] };
    const s = await server(hostOf({ gadgets: feed("gadgets", state) }), { era: "legacy" });
    expect(s.client.getServerCapabilities()?.resources).toMatchObject({ subscribe: true });
    const list = await s.client.listResources();
    expect(list.resources.map((r) => r.uri)).toEqual([statusUri("gadgets")]);
    const read = await s.client.readResource({ uri: statusUri("gadgets") });
    const content = read.contents[0] as { text: string };
    expect(JSON.parse(content.text)).toMatchObject({
      schema: "comforge-dispatch-status/v1",
      repository: "gadgets",
    });
    const updates: string[] = [];
    s.client.setNotificationHandler("notifications/resources/updated", (n) => {
      updates.push(n.params.uri);
    });
    await s.client.subscribeResource({ uri: statusUri("gadgets") });
    state.version = 2;
    for (let i = 0; i < 40 && updates.length === 0; i++) await Bun.sleep(100);
    expect(updates).toEqual([statusUri("gadgets")]);
    await s.client.unsubscribeResource({ uri: statusUri("gadgets") });
    await s.close();
  });

  test("subscribing to a repository the principal has no feed for is refused", async () => {
    world = createWorld();
    const s = await server(hostOf({ gadgets: feed("gadgets") }), {
      era: "legacy",
      who: principal(["read-only"], ["gadgets"]),
    });
    await expect(s.client.subscribeResource({ uri: statusUri("widgets") })).rejects.toThrow();
    await expect(s.client.readResource({ uri: statusUri("widgets") })).rejects.toThrow();
    await s.close();
  });

  test("over HTTP (stateless) the resource is readable but not subscribable: clients poll", async () => {
    world = createWorld();
    const s = await server(hostOf({ gadgets: feed("gadgets") }), { transport: "http" });
    const resources = s.client.getServerCapabilities()?.resources as
      | { subscribe?: boolean }
      | undefined;
    expect(resources?.subscribe).toBeUndefined();
    const caps = await s.call("comforge_capabilities");
    expect(caps.body.data.dispatch.subscriptions).toContain("poll comforge_dispatch_events");
    await s.close();
  });
});
