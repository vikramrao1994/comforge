import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { App } from "@modelcontextprotocol/ext-apps";
import { AppBridge, isToolVisibilityModelOnly } from "@modelcontextprotocol/ext-apps/app-bridge";
import { buildView, moduleFor, VIEWS } from "../../../tooling/apps/buildViews.ts";
import { KNOWLEDGE_EXPLORER_HTML } from "../src/apps/knowledgeExplorerView.ts";
import { REVIEW_DASHBOARD_HTML } from "../src/apps/reviewDashboardView.ts";
import {
  APP_RESOURCE_MIME,
  APPS_EXTENSION,
  appsExtension,
  KNOWLEDGE_EXPLORER_READS,
  KNOWLEDGE_EXPLORER_URI,
  REVIEW_DASHBOARD_READS,
  REVIEW_DASHBOARD_URI,
} from "../src/apps.ts";
import type { Principal } from "../src/contracts.ts";
import type { KnowledgeHost, KnowledgeSource, RemoteRepositoryBinding } from "../src/host.ts";
import type { ComforgeMcpOptions } from "../src/server.ts";
import { connect, createWorld, principal, type World } from "./harness.ts";

// #154 (#158 D): the opt-in knowledge explorer View, `ui://comforge/knowledge-explorer`. Wire
// through the official AppBridge and App over the real protocol; the rendered View is checked in
// Chromium by tooling/apps/explorerCheck.ts.

let world: World;
afterEach(() => world?.dispose());

const GADGETS: RemoteRepositoryBinding = { id: "gadgets", owner: "acme", name: "gadgets" };
const freshness = {
  status: "snapshot",
  indexedHead: "a".repeat(40),
  referenceHead: "a".repeat(40),
};
const calls: { repository: string; op: string }[] = [];
const source = (repository: string): KnowledgeSource => ({
  search: async () => {
    calls.push({ repository, op: "search" });
    return {
      kind: "search",
      freshness,
      results: [{ rank: 1, document: { path: `${repository}.md` } }],
      truncated: false,
    };
  },
  get: async () => {
    calls.push({ repository, op: "get" });
    return {
      kind: "get",
      status: "ok",
      freshness,
      document: { path: `${repository}.md` },
      sections: [],
    };
  },
  status: async () => ({
    kind: "status",
    source: "bundle",
    freshness,
    retrieval: "lexical",
    documents: 3,
  }),
});
const knowledge: KnowledgeHost = {
  source: (r) => (r.id === "widgets" || r.id === "gadgets" ? source(r.id) : undefined),
};

const options = (
  apps: ComforgeMcpOptions["apps"],
  p: Principal = principal(["read-only"]),
  extra: Partial<ComforgeMcpOptions> = {},
): ComforgeMcpOptions => ({
  repositories: [world.binding],
  remoteRepositories: [GADGETS],
  remote: {
    trustedConfig: () => {
      throw new Error("not read");
    },
    credentials: () => undefined,
  },
  host: world.host(),
  principal: p,
  transport: "stdio",
  knowledge,
  ...(apps ? { apps } : {}),
  ...extra,
});

const tools = async (s: Awaited<ReturnType<typeof connect>>) => (await s.client.listTools()).tools;

describe("the explorer bundle", () => {
  test("the committed module is what the sources build to, and holds only inline code", async () => {
    const digest = (t: string) => createHash("sha256").update(t).digest("hex");
    expect(digest(readFileSync(VIEWS["knowledge-explorer"].output, "utf8"))).toBe(
      digest(moduleFor(await buildView("knowledge-explorer"), "knowledge-explorer")),
    );
    expect(KNOWLEDGE_EXPLORER_HTML).toMatch(/^<!doctype html>/);
    expect(KNOWLEDGE_EXPLORER_HTML).not.toMatch(/<(script|link|img|iframe)[^>]+(src|href)=/i);
    expect(KNOWLEDGE_EXPLORER_HTML.match(/<\/script/gi)?.length).toBe(1);
    expect(KNOWLEDGE_EXPLORER_HTML.match(/<\/style/gi)?.length).toBe(1);
    const view = readFileSync(
      path.join(import.meta.dir, "..", "views", "knowledge-explorer", "view.ts"),
      "utf8",
    );
    for (const sink of [
      "innerHTML",
      "outerHTML",
      "insertAdjacentHTML",
      "document.write",
      "eval(",
      "new Function",
      "fetch(",
      "XMLHttpRequest",
      "openLink",
    ])
      expect(view).not.toContain(sink);
    // The View names exactly the three knowledge reads, and calls no other tool.
    const called = [...view.matchAll(/read\("(comforge_[a-z_]+)"/g)].map((m) => m[1]);
    expect(new Set(called)).toEqual(new Set(KNOWLEDGE_EXPLORER_READS));
  });
});

describe("advertised only when opted in, where the three knowledge reads are listed", () => {
  for (const era of ["legacy", "modern"] as const)
    test(`${era}: the knowledge tools name the View; its resource is the HTML with an empty CSP`, async () => {
      world = createWorld();
      const s = await connect(options({ knowledgeExplorer: true }), era);
      const listed = await tools(s);
      for (const name of KNOWLEDGE_EXPLORER_READS)
        expect(listed.find((t) => t.name === name)?._meta).toMatchObject({
          ui: { resourceUri: KNOWLEDGE_EXPLORER_URI, visibility: ["model", "app"] },
          "ui/resourceUri": KNOWLEDGE_EXPLORER_URI,
        });
      // Everything else is the model's only, including comforge_pr: the dashboard is off.
      for (const t of listed.filter((t) => !KNOWLEDGE_EXPLORER_READS.has(t.name)))
        expect(t._meta).toEqual({ ui: { visibility: ["model"] } });
      expect(Object.keys(s.client.getServerCapabilities()?.extensions ?? {})).toContain(
        APPS_EXTENSION,
      );
      const resources = (await s.client.listResources()).resources.map((r) => r.uri);
      expect(resources).toEqual([KNOWLEDGE_EXPLORER_URI]);
      const read = await s.client.readResource({ uri: KNOWLEDGE_EXPLORER_URI });
      const content = read.contents[0] as { mimeType: string; text: string; _meta: unknown };
      expect(content.mimeType).toBe(APP_RESOURCE_MIME);
      expect(content.text).toBe(KNOWLEDGE_EXPLORER_HTML);
      expect(content._meta).toMatchObject({
        ui: { csp: { connectDomains: [], resourceDomains: [] } },
      });
      await expect(s.client.readResource({ uri: REVIEW_DASHBOARD_URI })).rejects.toThrow();
      await s.close();
    });

  test("not offered by default, without a knowledge source, or where a knowledge read is not listed", async () => {
    world = createWorld();
    for (const o of [
      options(undefined),
      options({ knowledgeExplorer: true }, principal(["read-only"]), { knowledge: undefined }),
      options({ knowledgeExplorer: true }, principal(["read-only"]), { toolset: "review" }),
    ]) {
      const s = await connect(o);
      const listed = await tools(s);
      for (const t of listed) expect(t._meta).toBeUndefined();
      expect(Object.keys(s.client.getServerCapabilities()?.extensions ?? {})).not.toContain(
        APPS_EXTENSION,
      );
      await expect(s.client.readResource({ uri: KNOWLEDGE_EXPLORER_URI })).rejects.toThrow();
      await s.close();
    }
  });

  test("both Views: each tool names its own View, the app may call the union of their reads, nothing else", async () => {
    world = createWorld();
    const s = await connect(
      options(
        { knowledgeExplorer: true, reviewDashboard: true },
        principal(["read-only", "publisher", "reviewer"]),
      ),
      "modern",
    );
    const listed = await tools(s);
    expect(listed.find((t) => t.name === "comforge_pr")?._meta).toMatchObject({
      ui: { resourceUri: REVIEW_DASHBOARD_URI },
    });
    expect(listed.find((t) => t.name === "comforge_knowledge_get")?._meta).toMatchObject({
      ui: { resourceUri: KNOWLEDGE_EXPLORER_URI },
    });
    const appVisible = listed
      .filter((t) => !isToolVisibilityModelOnly(t as never))
      .map((t) => t.name)
      .sort();
    expect(appVisible).toEqual([...REVIEW_DASHBOARD_READS, ...KNOWLEDGE_EXPLORER_READS].sort());
    expect((await s.client.listResources()).resources.map((r) => r.uri).sort()).toEqual(
      [KNOWLEDGE_EXPLORER_URI, REVIEW_DASHBOARD_URI].sort(),
    );
    expect(
      (await s.client.readResource({ uri: REVIEW_DASHBOARD_URI })).contents[0] as { text: string },
    ).toMatchObject({ text: REVIEW_DASHBOARD_HTML });
    await s.close();
  });

  test("both Views asked for, the dashboard not offered: only the knowledge reads are app-visible", async () => {
    world = createWorld();
    // Without GitHub reads the server lists no comforge_pr, so the dashboard is not offered;
    // whatever of its reads remain listed must not become callable from the explorer.
    const s = await connect(
      options({ knowledgeExplorer: true, reviewDashboard: true }, principal(["read-only"]), {
        trackerReads: { available: false, reason: "offline" },
      }),
      "modern",
    );
    const listed = await tools(s);
    const appVisible = listed
      .filter((t) => !isToolVisibilityModelOnly(t as never))
      .map((t) => t.name)
      .sort();
    expect(appVisible).toEqual([...KNOWLEDGE_EXPLORER_READS].sort());
    expect((await s.client.listResources()).resources.map((r) => r.uri)).toEqual([
      KNOWLEDGE_EXPLORER_URI,
    ]);
    await s.close();
  });

  test("appsExtension() without options is the 0.16.0 dashboard only", () => {
    const registered: string[] = [];
    const ext = appsExtension();
    ext.setup({
      capability: () => {},
      mcp: { registerResource: (_n: string, uri: string) => registered.push(uri) },
    } as never);
    expect(registered).toEqual([REVIEW_DASHBOARD_URI]);
  });
});

describe("one read boundary for both Views (#158 revision, M4)", () => {
  test("a visibility-enforcing host lets either View read the other's reads, never a write or an unrelated read, and principal checks still apply", async () => {
    world = createWorld();
    const s = await connect(
      options(
        { knowledgeExplorer: true, reviewDashboard: true },
        { ...principal(["read-only", "publisher", "reviewer"]), repositories: ["widgets"] },
      ),
      "modern",
    );
    const listed = await tools(s);
    const bridge = new AppBridge(
      s.client as never,
      { name: "test-host", version: "0" },
      { serverTools: {}, serverResources: {} },
    );
    const [a, b] = InMemoryTransport.createLinkedPair();
    const view = new App(
      { name: "comforge-knowledge-explorer", version: "1" },
      {},
      { autoResize: false },
    );
    await Promise.all([bridge.connect(a as never), view.connect(b as never)]);
    const forward = bridge.oncalltool;
    bridge.oncalltool = async (params, extra) => {
      const tool = listed.find((t) => t.name === params.name);
      if (!tool || isToolVisibilityModelOnly(tool as never))
        throw new Error(`${params.name} is not available to the View`);
      return (forward as NonNullable<typeof forward>)(params, extra);
    };
    // The shared boundary, stated in the security model: the explorer can reach a dashboard read.
    const crossView = await view.callServerTool({
      name: "comforge_reviews",
      arguments: { repository: "widgets", pr: 1 },
    });
    expect(JSON.stringify(crossView.content)).not.toContain("not available to the View");
    // Never a write, and never a read neither View makes.
    for (const name of [
      "comforge_publish_review",
      "comforge_publish_comment",
      "comforge_status",
      "comforge_issue",
    ])
      await expect(
        view.callServerTool({ name, arguments: { repository: "widgets" } }),
      ).rejects.toThrow(/not available to the View/);
    // A read through the bridge is still the principal's: another repository is refused.
    const foreign = await view.callServerTool({
      name: "comforge_knowledge_search",
      arguments: { repository: "gadgets", query: "x" },
    });
    expect(foreign.isError).toBe(true);
    await s.close();
  });
});

describe("the explorer through the official AppBridge host", () => {
  async function hosted(p: Principal) {
    const s = await connect(options({ knowledgeExplorer: true }, p), "modern");
    const listed = await tools(s);
    const bridge = new AppBridge(
      s.client as never,
      { name: "test-host", version: "0" },
      { serverTools: {}, serverResources: {}, updateModelContext: { text: {} } },
    );
    const shared: unknown[] = [];
    bridge.onupdatemodelcontext = async (params) => {
      shared.push(params);
      return {};
    };
    const [a, b] = InMemoryTransport.createLinkedPair();
    const app = new App(
      { name: "comforge-knowledge-explorer", version: "1" },
      {},
      { autoResize: false },
    );
    await Promise.all([bridge.connect(a as never), app.connect(b as never)]);
    // After connect, which installs AppBridge's default forwarding. The host's duty: the
    // View calls only tools whose visibility includes it.
    const forward = bridge.oncalltool;
    const refused: string[] = [];
    bridge.oncalltool = async (params, extra) => {
      const tool = listed.find((t) => t.name === params.name);
      if (!tool || isToolVisibilityModelOnly(tool as never)) {
        refused.push(params.name);
        throw new Error(`${params.name} is not available to the View`);
      }
      return (forward as NonNullable<typeof forward>)(params, extra);
    };
    return { s, app, shared, refused };
  }

  test("the View reads search, get and status for its principal's repositories only", async () => {
    world = createWorld();
    calls.length = 0;
    const h = await hosted({ ...principal(["read-only"]), repositories: ["widgets"] });
    for (const name of KNOWLEDGE_EXPLORER_READS) {
      const r = await h.app.callServerTool({
        name,
        arguments: {
          repository: "widgets",
          ...(name === "comforge_knowledge_get" ? { path: "widgets.md" } : {}),
        },
      });
      expect(r.isError ?? false).toBe(false);
    }
    // Another repository is the same refusal as an unknown one; the source is never reached.
    const foreign = await h.app.callServerTool({
      name: "comforge_knowledge_search",
      arguments: { repository: "gadgets", query: "x" },
    });
    expect(foreign.isError).toBe(true);
    expect(JSON.stringify(foreign.content)).toContain("repository-not-served");
    expect(calls.every((c) => c.repository === "widgets")).toBe(true);
    // Any other tool is refused by the host before it reaches the server.
    await expect(
      h.app.callServerTool({ name: "comforge_status", arguments: { repository: "widgets" } }),
    ).rejects.toThrow(/not available to the View/);
    expect(h.refused).toEqual(["comforge_status"]);
    // Sharing is the View's explicit request, received by the host as given.
    await h.app.updateModelContext({ content: [{ type: "text", text: "[evidence] x" }] });
    expect(h.shared).toHaveLength(1);
    await h.s.close();
  });
});
