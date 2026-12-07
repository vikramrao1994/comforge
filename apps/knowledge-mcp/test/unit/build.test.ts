import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyCliShim, CLI_SHIM } from "../../build.ts";
import { HOST_VERSION, PINNED } from "../../src/version.ts";
import { headSnapshot } from "../support/fixture.ts";

const APP = path.join(import.meta.dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(APP, p), "utf8");

describe("the @comforge/cli compatibility shim", () => {
  const source = read("node_modules/@comforge/cli/dist/commands/agent.js");

  test("replaces exactly the load-time package.json read, and nothing else", () => {
    const out = applyCliShim(source, CLI_SHIM.version);
    expect(out).toContain(`export const PACKAGE_VERSION = "${CLI_SHIM.version}";`);
    expect(out).not.toContain('new URL("../../package.json", import.meta.url)');
    expect(out.length).toBeLessThan(source.length);
    expect(out.replace(/export const PACKAGE_VERSION = [^\n]*\n/, "")).toBe(
      source.replace(CLI_SHIM.pattern, "").replace(/^\n/m, ""),
    );
  });

  test("fails the build for another version or a changed source", () => {
    expect(() => applyCliShim(source, "0.18.2")).toThrow("Re-check");
    expect(() =>
      applyCliShim(source.replace("../../package.json", "../../pkg.json"), CLI_SHIM.version),
    ).toThrow("found 0 times");
  });
});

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
    expect(JSON.parse(read("node_modules/@comforge/cli/package.json")).version).toBe(
      CLI_SHIM.version,
    );
  });
});

describe("the production bundle", () => {
  test("builds, carries the shim, and contains no test route", async () => {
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
    expect(has(`PACKAGE_VERSION = "${CLI_SHIM.version}"`)).toBe(true);
    expect(has('new URL("../../package.json", import.meta.url)')).toBe(false);
    expect(has("__test")).toBe(false);
    expect(has("x-test-github-user")).toBe(false);
    expect(existsSync(path.join(APP, "dist", "worker.js"))).toBe(true);
  });
});
