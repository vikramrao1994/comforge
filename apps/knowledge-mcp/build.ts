/**
 * `bun build.ts [--snapshot DIR] [--entry FILE --outfile FILE]` — bundles the Worker into dist/worker.js for `wrangler deploy`
 * (which uploads it as-is: `no_bundle` in wrangler.jsonc).
 *
 * Two build-time steps, each asserted so a changed input fails the build instead of shipping:
 *
 * 1. The snapshot and manifest (scripts/snapshot.ts) become the module
 *    `comforge-knowledge-snapshot`, after the same verification the Worker repeats.
 * 2. Compatibility shim for published @comforge/cli 0.18.1: `commands/agent.js` reads its own
 *    package.json from disk when the module loads, which throws in workerd (no such file). The
 *    shim replaces exactly that expression with the installed package's version string, and fails
 *    the build if the expression is not found exactly once or the installed version is not the one
 *    this host pins. The upstream fix (a version literal, like @comforge/mcp's SERVER_VERSION)
 *    is proposed in this change; remove the shim once a release with it is pinned here.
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

export const CLI_SHIM = {
  file: /[\\/]@comforge[\\/]cli[\\/]dist[\\/]commands[\\/]agent\.js$/,
  version: "0.18.1",
  pattern:
    /export const PACKAGE_VERSION = \(\(\) => \{\n {4}try \{\n {8}return JSON\.parse\(readFileSync\(new URL\("\.\.\/\.\.\/package\.json", import\.meta\.url\), "utf8"\)\)\.version;\n {4}\}\n {4}catch \{\n {8}return JSON\.parse\(readFileSync\(new URL\("\.\.\/package\.json", import\.meta\.url\), "utf8"\)\)\.version;\n {4}\}\n\}\)\(\);/g,
};

export function applyCliShim(source: string, installedVersion: string): string {
  if (installedVersion !== CLI_SHIM.version)
    throw new Error(
      `@comforge/cli ${installedVersion} is installed; the shim is written for ${CLI_SHIM.version}. Re-check whether it is still needed.`,
    );
  const matches = source.match(CLI_SHIM.pattern) ?? [];
  if (matches.length !== 1)
    throw new Error(`the @comforge/cli version read was found ${matches.length} times, expected 1`);
  return source.replace(
    CLI_SHIM.pattern,
    `export const PACKAGE_VERSION = ${JSON.stringify(installedVersion)}; // comforge-knowledge-mcp build shim`,
  );
}

const cliShim: Plugin = {
  name: "comforge-cli-version-shim",
  setup(b) {
    b.onLoad({ filter: CLI_SHIM.file }, (args) => {
      const pkg = JSON.parse(
        readFileSync(path.join(path.dirname(args.path), "..", "..", "package.json"), "utf8"),
      ) as { version: string };
      return { contents: applyCliShim(readFileSync(args.path, "utf8"), pkg.version), loader: "js" };
    });
  },
};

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
    plugins: [cliShim, snapshotModule],
  });
  const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
  console.log(JSON.stringify({ ok: true, outfile: arg("--outfile") ?? "dist/worker.js", bytes }));
}
