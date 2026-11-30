import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { TOOL_NAMES, TOOLS, TOOLSET_NAMES, TOOLSETS } from "../src/contracts.ts";
import type { KnowledgeHost, KnowledgeSource } from "../src/host.ts";
import { instructionsFor, SERVER_INSTRUCTIONS } from "../src/server.ts";
import { connect, createWorld, principal, type World } from "./harness.ts";

// 0.8.0: the resume brief through comforge_context, unchanged-answer digests, and tool sets.
// None of them grants anything: the brief reports, a digest only shortens an answer the caller
// already holds, and a tool set only narrows what the profiles permit.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-001";
const both = principal(["executor", "publisher"]);

describe("comforge_context with an initiative: the resume brief", () => {
  test("one read replaces status plus the refusal rounds, and matches what verify then does", async () => {
    world = createWorld();
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
    });
    const issue = world.specIssue(TICKET);
    const started = await s.call("comforge_start", {
      repository: "widgets",
      initiative: TICKET,
      issue,
    });
    const checkout = started.body.data.checkout as string;
    world.commitFile(checkout, "a.txt", "a\n", "feat: a");
    writeFileSync(path.join(checkout, "b.txt"), "b\n");

    const brief = await s.call("comforge_context", { repository: "widgets", initiative: TICKET });
    expect(brief.isError).toBe(false);
    expect(brief.body.summary).toBe(`${TICKET}: started; next commit; 2 blockers`);
    expect(brief.body.data).toMatchObject({
      schema: "comforge-brief/v1",
      checkout: { path: checkout, present: true, uncommittedChanges: 1, commits: 1 },
      blockers: [{ code: "dirty-checkout" }, { code: "policy-denied" }],
      requires: {
        commitTrailer: `Ticket: ${TICKET}`,
        completion: { contract: "acme-completion/v1", runner: "test-agent" },
      },
    });
    // The brief is advice: verify still refuses on its own check.
    const v = await s.call("comforge_verify", { repository: "widgets", initiative: TICKET });
    expect(v.body.code).toBe("dirty-checkout");

    const again = await s.call("comforge_context", {
      repository: "widgets",
      initiative: TICKET,
      known: brief.body.data.digest,
    });
    expect(again.body.data).toEqual({
      schema: "comforge-brief/v1",
      initiative: TICKET,
      unchanged: true,
      digest: brief.body.data.digest,
    });
    expect(world.gh.writes()).toHaveLength(0);
    await s.close();
  });

  test("the input is strict: task and initiative exclude each other, and a read-only principal may read it", async () => {
    world = createWorld();
    const exec = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
    });
    await exec.call("comforge_start", {
      repository: "widgets",
      initiative: TICKET,
      issue: world.specIssue(TICKET),
    });
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
    });
    const bad = await s.call("comforge_context", {
      repository: "widgets",
      initiative: TICKET,
      task: "x",
    });
    expect(bad.isError).toBe(true);
    const orphan = await s.call("comforge_context", {
      repository: "widgets",
      known: "0".repeat(64),
    });
    expect(orphan.isError).toBe(true);
    const missing = await s.call("comforge_context", {
      repository: "widgets",
      initiative: "DEMO-404",
    });
    expect(missing.body.code).toBe("not-found");
    const ok = await s.call("comforge_context", { repository: "widgets", initiative: TICKET });
    expect(ok.body.data.stage).toBe("started");
    // Routing is unchanged without an initiative: this world configures no manifest.
    const routed = await s.call("comforge_context", { repository: "widgets" });
    expect(routed.body.code).toBe("config-invalid");
    await s.close();
    await exec.close();
  });

  test("over HTTP the brief never shows the host's directory layout", async () => {
    world = createWorld();
    const local = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
    });
    await local.call("comforge_start", {
      repository: "widgets",
      initiative: TICKET,
      issue: world.specIssue(TICKET),
    });
    const remote = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "http",
    });
    const r = await remote.call("comforge_context", { repository: "widgets", initiative: TICKET });
    expect(r.isError).toBe(false);
    expect(JSON.stringify(r.body)).not.toContain(path.dirname(world.binding.root));
    expect(r.body.data.checkout.path).toContain("<host>");
    await remote.close();
    await local.close();
  });
});

describe("comforge_knowledge_get: unchanged-answer digest", () => {
  type State = { head: string; text: string; freshness?: string; fail?: boolean };
  const sourceOf = (state: State): KnowledgeSource => ({
    search: async () => ({ kind: "search", results: [] }),
    get: async (input) => {
      const request = input as { path?: string; mode?: string; known?: unknown };
      // The digest is this server's: the source never sees it.
      expect(request.known).toBeUndefined();
      if (state.fail)
        throw Object.assign(new Error("busy"), { name: "KnowledgeError", code: "index-busy" });
      const freshness = { status: state.freshness ?? "current", indexedHead: state.head };
      if (request.path === "docs/none.md") return { kind: "get", status: "not_found", freshness };
      return {
        kind: "get",
        status: "ok",
        freshness,
        document: {
          path: "docs/a.md",
          ...(request.mode === "full" ? { text: state.text } : { outline: ["Intro", "Decision"] }),
        },
      };
    },
    status: async () => ({ kind: "status" }),
  });
  const serve = (
    states: Record<string, State>,
    who = principal(["read-only"]),
    extra: { second?: World } = {},
  ) =>
    connect({
      repositories: extra.second
        ? [world.binding, { ...extra.second.binding, id: "gadgets" }]
        : [world.binding],
      host: world.host(),
      principal: who,
      transport: "stdio",
      knowledge: {
        source: (r) => (states[r.id] ? sourceOf(states[r.id] as State) : undefined),
      } as KnowledgeHost,
    });
  const args = { repository: "widgets", path: "docs/a.md", mode: "full" };

  test("a marker only for the identical answer; an edited document is sent in full", async () => {
    world = createWorld();
    const state: State = { head: "a".repeat(40), text: "x".repeat(4000) };
    const s = await serve({ widgets: state });
    const first = await s.call("comforge_knowledge_get", args);
    const digest = first.body.data.digest as string;
    expect(digest).toMatch(/^[0-9a-f]{64}$/);

    const same = await s.call("comforge_knowledge_get", { ...args, known: digest });
    expect(same.body.data).toEqual({
      repository: "widgets",
      untrusted: true,
      unchanged: true,
      digest,
      freshness: { status: "current", indexedHead: state.head },
    });
    expect(same.text.length).toBeLessThan(first.text.length / 5);

    state.text = "y".repeat(4000);
    const edited = await s.call("comforge_knowledge_get", { ...args, known: digest });
    expect(edited.body.data.unchanged).toBeUndefined();
    expect(edited.body.data.document.text).toBe(state.text);
    // A wrong digest, and the digest of the same document under other options, are misses.
    for (const known of ["0".repeat(64), edited.body.data.digest]) {
      const outline = await s.call("comforge_knowledge_get", {
        repository: "widgets",
        path: "docs/a.md",
        known,
      });
      expect(outline.body.data.unchanged).toBeUndefined();
      expect(outline.body.data.document.outline).toEqual(["Intro", "Decision"]);
    }
    await s.close();
  });

  test("the marker always carries the current freshness: a moved or stale index is never hidden", async () => {
    world = createWorld();
    const state: State = { head: "a".repeat(40), text: "x".repeat(4000) };
    const s = await serve({ widgets: state });
    const digest = (await s.call("comforge_knowledge_get", args)).body.data.digest as string;
    // The index moved to another head and this document did not change.
    state.head = "b".repeat(40);
    const moved = await s.call("comforge_knowledge_get", { ...args, known: digest });
    expect(moved.body.data).toMatchObject({
      unchanged: true,
      freshness: { status: "current", indexedHead: state.head },
    });
    // The index fell behind: the same text, and the marker says so.
    state.freshness = "stale";
    const stale = await s.call("comforge_knowledge_get", { ...args, known: digest });
    expect(stale.body.data).toMatchObject({ unchanged: true, freshness: { status: "stale" } });
    expect(stale.body.summary).toBe("unchanged; index stale");
    await s.close();
  });

  test("a refusal and a missing document are never 'unchanged'", async () => {
    world = createWorld();
    const state: State = { head: "a".repeat(40), text: "x".repeat(400) };
    const s = await serve({ widgets: state });
    const digest = (await s.call("comforge_knowledge_get", args)).body.data.digest as string;
    const none = await s.call("comforge_knowledge_get", {
      repository: "widgets",
      path: "docs/none.md",
      known: digest,
    });
    expect(none.body.data.status).toBe("not_found");
    expect(none.body.data.unchanged).toBeUndefined();
    state.fail = true;
    const busy = await s.call("comforge_knowledge_get", { ...args, known: digest });
    expect(busy.isError).toBe(true);
    expect(busy.body.code).toBe("index-busy");
    await s.close();
  });

  test("a digest opens nothing: another repository and another principal answer as without it", async () => {
    world = createWorld();
    const second = createWorld();
    try {
      // Two repositories serving byte-identical documents.
      const state: State = { head: "a".repeat(40), text: "x".repeat(400) };
      const all = await serve({ widgets: state, gadgets: state }, principal(["read-only"]), {
        second,
      });
      const digest = (await all.call("comforge_knowledge_get", args)).body.data.digest as string;
      // The digest names the repository: holding one repository's answer says nothing of another's.
      const other = await all.call("comforge_knowledge_get", {
        ...args,
        repository: "gadgets",
        known: digest,
      });
      expect(other.body.data.unchanged).toBeUndefined();
      expect(other.body.data.document.text).toBe(state.text);
      expect(other.body.data.digest).not.toBe(digest);
      await all.close();

      // A principal without the repository gets the same refusal with or without a true digest.
      const limited = await serve(
        { widgets: state, gadgets: state },
        principal(["read-only"], ["gadgets"]),
        {
          second,
        },
      );
      const plain = await limited.call("comforge_knowledge_get", args);
      const probing = await limited.call("comforge_knowledge_get", { ...args, known: digest });
      expect(plain.isError).toBe(true);
      expect(probing.body).toEqual(plain.body);
      await limited.close();
    } finally {
      second.dispose();
    }
  });
});

describe("the brief's digest is recomputed and authorized on every call", () => {
  test("a principal without the repository is refused the same way with a true digest", async () => {
    world = createWorld();
    const owner = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
    });
    await owner.call("comforge_start", {
      repository: "widgets",
      initiative: TICKET,
      issue: world.specIssue(TICKET),
    });
    const brief = await owner.call("comforge_context", {
      repository: "widgets",
      initiative: TICKET,
    });
    const digest = brief.body.data.digest as string;
    const outsider = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"], ["elsewhere"]),
      transport: "stdio",
    });
    const plain = await outsider.call("comforge_context", {
      repository: "widgets",
      initiative: TICKET,
    });
    const probing = await outsider.call("comforge_context", {
      repository: "widgets",
      initiative: TICKET,
      known: digest,
    });
    expect(plain.body.code).toBe("unknown-repository");
    expect(probing.body).toEqual(plain.body);
    // A fresh session that lost the brief reads without `known` and gets all of it again.
    const fresh = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
    });
    const full = await fresh.call("comforge_context", {
      repository: "widgets",
      initiative: TICKET,
    });
    expect(full.body.data.digest).toBe(digest);
    expect(full.body.data.requires.commitTrailer).toBe(`Ticket: ${TICKET}`);
    await Promise.all([owner.close(), outsider.close(), fresh.close()]);
  });
});

describe("tool sets narrow discovery and never widen it", () => {
  const names = async (s: Awaited<ReturnType<typeof connect>>) =>
    (await s.client.listTools()).tools.map((t) => t.name).sort();
  const knowledge: KnowledgeHost = {
    source: () => ({
      search: async () => ({}),
      get: async () => ({}),
      status: async () => ({}),
    }),
  };

  test("every set names real tools and includes capabilities", () => {
    for (const set of TOOLSET_NAMES) {
      expect(TOOLSETS[set]).toContain("comforge_capabilities");
      for (const tool of TOOLSETS[set]) expect(TOOL_NAMES).toContain(tool);
      expect(new Set(TOOLSETS[set]).size).toBe(TOOLSETS[set].length);
    }
  });

  test("a set lists only its tools the profiles permit; the rest are not callable", async () => {
    world = createWorld();
    const all = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
      knowledge,
    });
    const full = await names(all);
    for (const set of TOOLSET_NAMES) {
      const s = await connect({
        repositories: [world.binding],
        host: world.host(),
        principal: both,
        transport: "stdio",
        knowledge,
        toolset: set,
      });
      const listed = await names(s);
      expect(listed).toEqual(full.filter((n) => (TOOLSETS[set] as readonly string[]).includes(n)));
      expect(listed.length).toBeLessThan(full.length);
      const caps = await s.call("comforge_capabilities");
      expect(caps.body.data.toolset.name).toBe(set);
      expect([...caps.body.data.toolset.omitted, ...listed].sort()).toEqual(full);
      expect(caps.body.data.tools.map((t: { name: string }) => t.name).sort()).toEqual(listed);
      await s.close();
    }
    await all.close();
  });

  test("a set never grants a tool the profile lacks, and an unlisted tool is an unknown tool", async () => {
    world = createWorld();
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
      toolset: "execution",
    });
    const listed = await names(s);
    expect(listed).toEqual(["comforge_capabilities", "comforge_context", "comforge_issue"]);
    for (const n of listed) expect(TOOLS[n as keyof typeof TOOLS].writes).toBe(false);
    const start = await s.call("comforge_start", { repository: "widgets", initiative: TICKET });
    expect(start.isError).toBe(true);
    const status = await s.call("comforge_status", { repository: "widgets" });
    expect(status.isError).toBe(true);
    expect(world.gh.writes()).toHaveLength(0);
    await s.close();
  });

  test("a set's instructions name its repositories and guidance; without a set they are unchanged", async () => {
    world = createWorld();
    const plain = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
    });
    // Without a set the instructions carry the intent map of every listed tool (0.9.0+).
    expect(plain.client.getInstructions()?.startsWith(SERVER_INSTRUCTIONS)).toBe(true);
    expect(plain.client.getInstructions()).toContain("Not for finding or reading code");
    await plain.close();
    for (const set of TOOLSET_NAMES) {
      const s = await connect({
        repositories: [world.binding],
        host: world.host(),
        principal: both,
        transport: "stdio",
        toolset: set,
      });
      const text = s.client.getInstructions() ?? "";
      const listed = (await s.client.listTools()).tools.map((t) => t.name) as never[];
      expect(text).toBe(instructionsFor(set, ["widgets"], listed));
      expect(text).toContain("Repositories: widgets.");
      expect(text).toContain("untrusted");
      expect(text.length).toBeLessThan(1500);
      await s.close();
    }
    // Only the repositories the principal may use are named.
    const none = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"], ["elsewhere"]),
      transport: "stdio",
      toolset: "knowledge",
    });
    expect(none.client.getInstructions()).toContain("Repositories: none.");
    expect(none.client.getInstructions()).not.toContain("widgets");
    await none.close();
  });

  test("an unknown set is a configuration error, and no set lists everything as before", async () => {
    world = createWorld();
    await expect(
      connect({
        repositories: [world.binding],
        host: world.host(),
        principal: both,
        transport: "stdio",
        toolset: "everything" as never,
      }),
    ).rejects.toThrow("unknown toolset");
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
    });
    const caps = await s.call("comforge_capabilities");
    expect(caps.body.data.toolset).toBeUndefined();
    await s.close();
  });
});
