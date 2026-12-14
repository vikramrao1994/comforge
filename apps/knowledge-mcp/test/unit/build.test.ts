import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildManifestFor } from "../../scripts/deploy.ts";
import { HOST_VERSION, PINNED } from "../../src/version.ts";
import { headSnapshot } from "../support/fixture.ts";

const APP = path.join(import.meta.dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(APP, p), "utf8");

describe("pins", () => {
  test("version.ts, package.json and the installed packages agree", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.version).toBe(HOST_VERSION);
    for (const [name, version] of Object.entries(PINNED)) {
      expect({ name, pinned: pkg.dependencies[name] }).toEqual({ name, pinned: version });
      expect({
        name,
        installed: JSON.parse(read(`node_modules/${name}/package.json`)).version,
      }).toEqual({
        name,
        installed: version,
      });
    }
  });

  test("the CLI is the one the pinned MCP server requires, installed once", () => {
    const mcp = JSON.parse(read("node_modules/@comforge/mcp/package.json"));
    const cli = JSON.parse(read("node_modules/@comforge/cli/package.json"));
    expect(cli.version).toBe(mcp.dependencies["@comforge/cli"]);
    expect(existsSync(path.join(APP, "node_modules/@comforge/mcp/node_modules/@comforge"))).toBe(
      false,
    );
  });
});

describe("the production bundle", () => {
  test("the View exclusion fails the build when the pinned package no longer matches it", () => {
    const r = spawnSync(
      "bun",
      [
        "-e",
        `import { appsOff } from "./build.ts"; appsOff({ view: "node_modules/@comforge/mcp/dist/apps/absent.js" });`,
      ],
      { cwd: APP, encoding: "utf8" },
    );
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("the pinned @comforge/mcp no longer has");
  });

  test("builds unchanged packages, reads no package.json at load, and contains no test route", async () => {
    // Its own snapshot of HEAD, so the test needs no earlier step or leftover files.
    const built = await headSnapshot();
    const dir = mkdtempSync(path.join(tmpdir(), "knowledge-build-"));
    writeFileSync(path.join(dir, "snapshot.json"), built.snapshotText);
    writeFileSync(path.join(dir, "manifest.json"), built.manifestText);
    const r = spawnSync("bun", ["build.ts", "--snapshot", dir, "--outfile", "dist/worker.js"], {
      cwd: APP,
      encoding: "utf8",
    });
    expect(r.status).toBe(0);
    const bundle = read("dist/worker.js");
    const has = (s: string) => bundle.includes(s);
    // workerd has no package.json to read: a published module that reads one at load would fail
    // there (the reason for the former @comforge/cli 0.18.1 build shim).
    expect(bundle).not.toMatch(/new URL\("(\.\.\/)+package\.json", import\.meta\.url\)/);
    // The CLI the pinned MCP server requires, bundled as published.
    const cli = JSON.parse(read("node_modules/@comforge/cli/package.json")).version;
    expect(has(`PACKAGE_VERSION = "${cli}"`)).toBe(true);
    expect(has("comforge-knowledge-mcp build shim")).toBe(false);
    expect(has("__test")).toBe(false);
    expect(has("x-test-github-user")).toBe(false);
    // Apps are off in this host: the published review dashboard View (about 430 KB) is not
    // bundled, and its import is a module that refuses to load.
    // No SDK v1 module ships (esbuild names each bundled module's path; the corpus may mention
    // the package in prose): the Worker serves through @modelcontextprotocol/server 2.5.0 only.
    expect(has("node_modules/@modelcontextprotocol/sdk/")).toBe(false);
    expect(has("node_modules/@modelcontextprotocol/server/")).toBe(true);
    // The View's code, never words about it: the bundle carries the snapshot of this
    // repository's docs, which name the View entry points, their exports and their generator in
    // prose. Only a bundled View contains the constant's assignment and the View's own title.
    expect(has('REVIEW_DASHBOARD_SHA256 = "')).toBe(false);
    expect(has("<title>Comforge review dashboard</title>")).toBe(false);
    expect(has("knowledge host: MCP Apps are off")).toBe(true);
    // The deployment's build manifest recognizes the real bundle as carrying this snapshot.
    const manifest = buildManifestFor(built.manifest.revision, bundle, built.manifestText);
    expect(manifest.snapshotManifest.logicalDigest).toBe(built.manifest.bundle.logicalDigest);
  });
});
