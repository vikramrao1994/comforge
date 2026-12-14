/**
 * `bun build.ts [--snapshot DIR] [--entry FILE --outfile FILE]` — bundles the Worker into dist/worker.js for `wrangler deploy`
 * (which uploads it as-is: `no_bundle` in wrangler.jsonc).
 *
 * The snapshot and manifest (scripts/snapshot.ts) become the module `comforge-knowledge-snapshot`,
 * after the same verification the Worker repeats, so a changed input fails the build instead of
 * shipping. The published packages are bundled unchanged: since `@comforge/cli` 0.18.2 no module
 * reads its own package.json when it loads (test/unit/build.test.ts checks the bundle).
 *
 * MCP Apps are off in this host (src/mcp.ts never passes `apps`), so the published review
 * dashboard View, which `@comforge/mcp` loads with a dynamic import only when Apps are on, is not
 * bundled (`appsOff`): esbuild without splitting would otherwise inline about 430 KB the Worker
 * never serves.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { build, type Plugin } from "esbuild";

const root = import.meta.dirname;
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const snapshotDir = path.resolve(arg("--snapshot") ?? path.join(root, ".snapshot"));

const snapshotModule: Plugin = {
  name: "comforge-knowledge-snapshot",
  setup(b) {
    b.onResolve({ filter: /^comforge-knowledge-snapshot$/ }, () => ({
      path: "snapshot",
      namespace: "comforge-knowledge-snapshot",
    }));
    b.onLoad({ filter: /.*/, namespace: "comforge-knowledge-snapshot" }, async () => {
      const snapshot = readFileSync(path.join(snapshotDir, "snapshot.json"), "utf8");
      const manifest = readFileSync(path.join(snapshotDir, "manifest.json"), "utf8");
      // Verify before shipping, with the code the Worker runs.
      const { verifySnapshot } = await import("./src/verifySnapshot.ts");
      verifySnapshot(snapshot, manifest);
      return {
        contents: `export const SNAPSHOT_TEXT = ${JSON.stringify(snapshot)};\nexport const MANIFEST_TEXT = ${JSON.stringify(manifest)};\n`,
        loader: "js",
      };
    });
  },
};

/** The View module of the pinned `@comforge/mcp`, and the import its Apps extension uses. */
const VIEW = "node_modules/@comforge/mcp/dist/apps/reviewDashboardView.js";
const VIEW_IMPORT = /^\.\/apps\/reviewDashboardView\.js$/;

/**
 * Leaves the review dashboard View out of the bundle: its one import resolves to a module that
 * refuses to load, so a host that turned Apps on by mistake fails that read instead of serving
 * anything. Fails closed both ways: the build stops when the pinned package no longer has the
 * View, and when the build never met its import (the bundle would then carry it, or the package
 * changed how it loads it); test/unit/build.test.ts checks the bundle.
 */
export function appsOff(options: { view?: string } = {}): { plugin: Plugin; excluded(): boolean } {
  const file = path.resolve(root, options.view ?? VIEW);
  if (!existsSync(file))
    throw new Error(
      `the pinned @comforge/mcp no longer has ${path.relative(root, file)}: review the View exclusion in build.ts`,
    );
  const view = realpathSync(file);
  let met = false;
  const plugin: Plugin = {
    name: "comforge-apps-off",
    setup(b) {
      b.onResolve({ filter: VIEW_IMPORT }, (args) => {
        const resolved = path.resolve(args.resolveDir, args.path);
        if (!existsSync(resolved) || realpathSync(resolved) !== view) return undefined;
        met = true;
        return { path: view, namespace: "comforge-apps-off" };
      });
      b.onLoad({ filter: /.*/, namespace: "comforge-apps-off" }, () => ({
        contents:
          'throw new Error("knowledge host: MCP Apps are off; the review dashboard View is not bundled");\nexport const REVIEW_DASHBOARD_HTML = "";\n',
        loader: "js",
      }));
    },
  };
  return { plugin, excluded: () => met };
}

if (import.meta.main) {
  const views = appsOff();
  const result = await build({
    entryPoints: [path.resolve(root, arg("--entry") ?? "src/worker.ts")],
    outfile: path.resolve(root, arg("--outfile") ?? "dist/worker.js"),
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2024",
    conditions: ["workerd", "worker", "import", "default"],
    mainFields: ["module", "main"],
    external: ["cloudflare:*", "node:*"],
    minify: false,
    sourcemap: false,
    legalComments: "none",
    metafile: true,
    logLevel: "warning",
    plugins: [snapshotModule, views.plugin],
  });
  if (!views.excluded())
    throw new Error(
      "the build never met @comforge/mcp's View import: review the View exclusion in build.ts",
    );
  const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
  console.log(JSON.stringify({ ok: true, outfile: arg("--outfile") ?? "dist/worker.js", bytes }));
}
