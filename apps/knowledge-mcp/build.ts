/**
 * `bun build.ts [--snapshot DIR] [--entry FILE --outfile FILE]` — bundles the Worker into dist/worker.js for `wrangler deploy`
 * (which uploads it as-is: `no_bundle` in wrangler.jsonc).
 *
 * The snapshot and manifest (scripts/snapshot.ts) become the module `comforge-knowledge-snapshot`,
 * after the same verification the Worker repeats, so a changed input fails the build instead of
 * shipping. The published packages are bundled unchanged: since `@comforge/cli` 0.18.2 no module
 * reads its own package.json when it loads (test/unit/build.test.ts checks the bundle).
 */
import { readFileSync } from "node:fs";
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

if (import.meta.main) {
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
    plugins: [snapshotModule],
  });
  const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
  console.log(JSON.stringify({ ok: true, outfile: arg("--outfile") ?? "dist/worker.js", bytes }));
}
