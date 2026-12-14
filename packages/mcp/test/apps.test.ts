import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { App } from "@modelcontextprotocol/ext-apps";
import { AppBridge, isToolVisibilityModelOnly } from "@modelcontextprotocol/ext-apps/app-bridge";
import {
  buildReviewDashboard,
  inlineSafe,
  moduleFor,
  OUTPUT,
} from "../../../tooling/apps/buildViews.ts";
import { REVIEW_DASHBOARD_HTML } from "../src/apps/reviewDashboardView.ts";
import {
  APP_RESOURCE_MIME,
  APPS_EXTENSION,
  REVIEW_DASHBOARD_READS,
  REVIEW_DASHBOARD_URI,
} from "../src/apps.ts";
import type { Principal } from "../src/contracts.ts";
import type { ComforgeMcpOptions } from "../src/server.ts";
import { connect, createWorld, principal, type World } from "./harness.ts";

// MCP Apps (io.modelcontextprotocol/ui): the opt-in review dashboard. The host side is the
// official AppBridge from @modelcontextprotocol/ext-apps 2.0.4 and the View side its App class,
// connected over the real protocol; the rendered View is exercised in a browser separately
// (docs/reports/mcp-modernization-001.md).

let world: World;
afterEach(() => world?.dispose());
const SHA = "c".repeat(40);

function seeded() {
  world = createWorld();
  const pr = world.gh.seedPull("feature", SHA, { title: 'Ship <img src=x onerror="alert(1)">' });
  world.checkRuns.set(SHA, [
    { name: "lint", status: "completed", conclusion: "success" },
    { name: "e2e", status: "completed", conclusion: "skipped" },
    { name: "tests", status: "in_progress", conclusion: null },
  ]);
  world.files.set(pr.number, [
    { filename: "src/a.ts", status: "modified", additions: 3, deletions: 1, changes: 4 },
  ]);
  return pr;
}

const options = (
  apps: boolean,
  p: Principal = principal(["read-only"]),
  extra: Partial<ComforgeMcpOptions> = {},
): ComforgeMcpOptions => ({
  repositories: [world.binding],
  host: world.host(),
  principal: p,
  transport: "stdio",
  ...(apps ? { apps: { reviewDashboard: true } } : {}),
  ...extra,
});

describe("the View bundle", () => {
  test("the committed module is what the sources build to", async () => {
    const digest = (t: string) => createHash("sha256").update(t).digest("hex");
    // Compared by digest: a stale module is reported without printing it.
    expect(digest(readFileSync(OUTPUT, "utf8"))).toBe(
      digest(moduleFor(await buildReviewDashboard())),
    );
  });

  test("loads nothing from the network and parses no data as HTML", () => {
    // No external script, style, frame or image; scripts and styles are inline.
    expect(REVIEW_DASHBOARD_HTML).not.toMatch(/<(script|link|img|iframe)[^>]+(src|href)=/i);
    expect(REVIEW_DASHBOARD_HTML).toMatch(/^<!doctype html>/);
    const view = readFileSync(
      path.join(import.meta.dir, "..", "views", "review-dashboard", "view.ts"),
      "utf8",
    );
    for (const sink of [
      "innerHTML",
      "outerHTML",
      "insertAdjacentHTML",
      "document.write",
      "eval(",
      "new Function",
    ])
      expect(view).not.toContain(sink);
    // Only raster images, never SVG (active content).
    expect(view).toContain('new Set(["image/png", "image/jpeg", "image/gif", "image/webp"])');
  });
});

describe("advertised only when opted in, where comforge_pr is listed", () => {
  for (const era of ["legacy", "modern"] as const)
    test(`${era}: the tool names the View, the resource is the HTML with its CSP, the extension is declared`, async () => {
      seeded();
      const s = await connect(options(true), era);
      const pr = (await s.client.listTools()).tools.find((t) => t.name === "comforge_pr");
      expect(pr?._meta).toMatchObject({
        ui: { resourceUri: REVIEW_DASHBOARD_URI },
        "ui/resourceUri": REVIEW_DASHBOARD_URI,
      });
      expect(Object.keys(s.client.getServerCapabilities()?.extensions ?? {})).toContain(
        APPS_EXTENSION,
      );
      // The View resource never changes: no list-changed stream to hold open for it.
      expect(s.client.getServerCapabilities()?.resources).toEqual({ listChanged: false });
      const read = await s.client.readResource({ uri: REVIEW_DASHBOARD_URI });
      const content = read.contents[0] as { mimeType: string; text: string };
      expect(content.mimeType).toBe(APP_RESOURCE_MIME);
      expect(content.text).toBe(REVIEW_DASHBOARD_HTML);
      const listed = (await s.client.listResources()).resources.find(
        (r) => r.uri === REVIEW_DASHBOARD_URI,
      );
      expect(listed?._meta).toMatchObject({
        ui: { csp: { connectDomains: [], resourceDomains: [] } },
      });
      // The other tools gain only their visibility, which a client without Apps ignores.
      const others = (await s.client.listTools()).tools.filter((t) => t.name !== "comforge_pr");
      for (const t of others)
        expect(t._meta).toEqual(
          REVIEW_DASHBOARD_READS.has(t.name) ? undefined : { ui: { visibility: ["model"] } },
        );
      await s.close();
    });

  test("not offered by default, nor to a principal without comforge_pr", async () => {
    seeded();
    for (const o of [
      options(false),
      options(true, principal(["read-only"]), { toolset: "knowledge" }),
    ]) {
      const s = await connect(o);
      const pr = (await s.client.listTools()).tools.find((t) => t.name === "comforge_pr");
      expect(pr?._meta).toBeUndefined();
      expect(Object.keys(s.client.getServerCapabilities()?.extensions ?? {})).not.toContain(
        APPS_EXTENSION,
      );
      await expect(s.client.readResource({ uri: REVIEW_DASHBOARD_URI })).rejects.toThrow();
      await s.close();
    }
  });
});

describe("the View through the official AppBridge host", () => {
  async function hosted(p: Principal = principal(["read-only"])) {
    const s = await connect(options(true, p), "modern");
    const bridge = new AppBridge(
      s.client as never,
      { name: "test-host", version: "0" },
      { serverTools: {}, serverResources: {} },
    );
    const [a, b] = InMemoryTransport.createLinkedPair();
    // Headless: no DOM to measure, so no auto-resize.
    const app = new App(
      { name: "comforge-review-dashboard", version: "1" },
      {},
      { autoResize: false },
    );
    let received: unknown;
    app.ontoolresult = (r) => {
      received = r;
    };
    await Promise.all([bridge.connect(a as never), app.connect(b as never)]);
    return { s, bridge, app, received: () => received };
  }

  test("the View receives the comforge_pr result and reads through the same checks", async () => {
    const pr = seeded();
    const h = await hosted();
    const result = await h.s.client.callTool({
      name: "comforge_pr",
      arguments: { repository: "widgets", number: pr.number },
    });
    await h.bridge.sendToolResult(result as never);
    await new Promise((r) => setTimeout(r, 20));
    expect((h.received() as { structuredContent: unknown }).structuredContent).toEqual(
      result.structuredContent,
    );
    // The View's own reads: live data, bound to the head the result named.
    const detail = await h.app.callServerTool({
      name: "comforge_pr",
      arguments: {
        repository: "widgets",
        number: pr.number,
        include: ["checks", "files"],
        expectedHeadSha: SHA,
      },
    });
    expect(detail.structuredContent).toMatchObject({
      ok: true,
      data: {
        checks: { state: "pending", counts: { passed: 1, skipped: 1 }, pending: ["tests"] },
        files: [{ path: "src/a.ts", status: "modified" }],
      },
    });
    // The PR title is untrusted text, carried as data.
    expect(JSON.stringify(detail.structuredContent)).toContain("onerror");
    expect(
      (detail.structuredContent as { data: { pullRequest: { title: { trust: string } } } }).data
        .pullRequest.title,
    ).toMatchObject({ trust: "untrusted" });
    // A head that moved is refused, never mixed in.
    const moved = await h.app.callServerTool({
      name: "comforge_pr",
      arguments: { repository: "widgets", number: pr.number, expectedHeadSha: "d".repeat(40) },
    });
    expect(moved.isError).toBe(true);
    await h.s.close();
  });

  test("the bridge grants nothing: another repository and an unlisted tool are refused", async () => {
    seeded();
    const h = await hosted({ ...principal(["read-only"]), repositories: ["widgets"] });
    const foreign = await h.app.callServerTool({
      name: "comforge_pr",
      arguments: { repository: "elsewhere", number: 1 },
    });
    expect(foreign.isError).toBe(true);
    expect(JSON.stringify(foreign.content)).toContain("unknown-repository");
    await expect(
      h.app.callServerTool({
        name: "comforge_publish_review",
        arguments: { repository: "widgets", pr: 1 },
      }),
    ).rejects.toThrow();
    await h.s.close();
  });
});

describe("the View can call reads only", () => {
  test("every tool but the View's four reads is model-only; the read content carries the CSP", async () => {
    seeded();
    const s = await connect(
      options(true, principal(["read-only", "publisher", "reviewer"])),
      "modern",
    );
    const tools = (await s.client.listTools()).tools;
    const writes = tools.filter((t) =>
      ["comforge_publish_review", "comforge_publish_specification", "comforge_deliver"].includes(
        t.name,
      ),
    );
    expect(writes.length).toBeGreaterThan(0);
    for (const t of writes) expect(t._meta).toEqual({ ui: { visibility: ["model"] } });
    // Reads the View does not make are the model's only too: least privilege for the View.
    for (const name of ["comforge_issue", "comforge_comments", "comforge_status"])
      expect(tools.find((t) => t.name === name)?._meta).toEqual({ ui: { visibility: ["model"] } });
    expect(tools.find((t) => t.name === "comforge_reviews")?._meta).toBeUndefined();
    const appVisible = tools
      .filter((t) => !isToolVisibilityModelOnly(t as never))
      .map((t) => t.name)
      .sort();
    expect(appVisible).toEqual([...REVIEW_DASHBOARD_READS].sort());
    const read = await s.client.readResource({ uri: REVIEW_DASHBOARD_URI });
    expect(read.contents[0]?._meta).toMatchObject({
      ui: { csp: { connectDomains: [], resourceDomains: [] } },
    });
    await s.close();
  });

  test("a host that enforces visibility keeps a publisher's View from writing; the server cannot tell", async () => {
    const pr = seeded();
    const s = await connect(
      options(true, principal(["read-only", "publisher", "reviewer"])),
      "modern",
    );
    const tools = (await s.client.listTools()).tools;
    const bridge = new AppBridge(
      s.client as never,
      { name: "test-host", version: "0" },
      { serverTools: {}, serverResources: {} },
    );
    const [a, b] = InMemoryTransport.createLinkedPair();
    const app = new App({ name: "v", version: "1" }, {}, { autoResize: false });
    await Promise.all([bridge.connect(a as never), app.connect(b as never)]);
    // AppBridge's default forwards every call: the enforcement is the host's, as here.
    const forward = bridge.oncalltool;
    bridge.oncalltool = async (params, extra) => {
      const tool = tools.find((t) => t.name === params.name);
      if (!tool || isToolVisibilityModelOnly(tool as never))
        throw new Error(`${params.name} is not available to the View`);
      return (forward as NonNullable<typeof forward>)(params, extra);
    };
    await expect(
      app.callServerTool({
        name: "comforge_publish_comment",
        arguments: { repository: "widgets", pr: 1, body: "x", execute: true },
      }),
    ).rejects.toThrow(/not available to the View/);
    const read = await app.callServerTool({
      name: "comforge_pr",
      arguments: { repository: "widgets", number: pr.number },
    });
    expect(read.isError ?? false).toBe(false);
    await s.close();
  });
});

describe("inline script and style stay inline", () => {
  test("a closing tag in any case and a comment opener are escaped", () => {
    expect(inlineSafe("a</script>b</SCRIPT>c<!--d", "script")).toBe(
      "a<\\/script>b<\\/SCRIPT>c<\\!--d",
    );
    expect(inlineSafe("x</Style>", "style")).toBe("x<\\/Style>");
    // The built document has exactly one closing tag of each, its own.
    expect(REVIEW_DASHBOARD_HTML.match(/<\/script/gi)?.length).toBe(1);
    expect(REVIEW_DASHBOARD_HTML.match(/<\/style/gi)?.length).toBe(1);
    expect(REVIEW_DASHBOARD_HTML).not.toContain("<!--");
  });
});

describe("the hosted Worker's bundle check stays meaningful", () => {
  test("no committed doc quotes a View's code markers", () => {
    // apps/knowledge-mcp/test/unit/build.test.ts proves the Worker bundles no View by looking for
    // these two strings; the bundle also carries the snapshot of the docs, so no doc may hold them.
    const root = path.join(import.meta.dir, "..", "..", "..");
    const markers = ['REVIEW_DASHBOARD_SHA256 = "', "<title>Comforge review dashboard</title>"];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (entry.name.endsWith(".md")) {
          const text = readFileSync(p, "utf8");
          for (const m of markers)
            if (text.includes(m)) offenders.push(`${path.relative(root, p)}: ${m}`);
        }
      }
    };
    walk(path.join(root, "docs"));
    expect(offenders).toEqual([]);
  });
});
