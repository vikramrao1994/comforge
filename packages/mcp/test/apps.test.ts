import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { App } from "@modelcontextprotocol/ext-apps";
import { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";
import { buildReviewDashboard, moduleFor, OUTPUT } from "../../../tooling/apps/buildViews.ts";
import { REVIEW_DASHBOARD_HTML } from "../src/apps/reviewDashboardView.ts";
import { APP_RESOURCE_MIME, APPS_EXTENSION, REVIEW_DASHBOARD_URI } from "../src/apps.ts";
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
      // Nothing else changes for a client that does not render Apps.
      const others = (await s.client.listTools()).tools.filter((t) => t.name !== "comforge_pr");
      expect(others.every((t) => t._meta === undefined)).toBe(true);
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
  test("write and executing tools are model-only; the read content carries the CSP", async () => {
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
    expect(tools.find((t) => t.name === "comforge_reviews")?._meta).toBeUndefined();
    const read = await s.client.readResource({ uri: REVIEW_DASHBOARD_URI });
    expect(read.contents[0]?._meta).toMatchObject({
      ui: { csp: { connectDomains: [], resourceDomains: [] } },
    });
    await s.close();
  });
});
