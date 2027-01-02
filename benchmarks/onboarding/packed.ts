/**
 * Cost: none — builds and installs packages; no model
 *
 *   bun benchmarks/onboarding/packed.ts --out DIR
 *
 * The two arms of the live comparison as a person has them: `DIR/base` is the last CLI on npm, and
 * `DIR/candidate` is this tree's CLI, packed as it would be published. The other packages come from npm at
 * the versions the candidate names. From source, Node strips types and loads the workspace: that is a
 * different program (issue #241).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  compileDistribution,
  distributionManifest,
  packStaged,
} from "../../tooling/release/pack.ts";

const at = process.argv.indexOf("--out");
const out = path.resolve(process.argv[at + 1] ?? "");
if (at < 0 || !process.argv[at + 1]) throw new Error("--out DIR is required");
const REPO = path.resolve(import.meta.dir, "../..");
const from = path.join(REPO, "packages/cli");
const manifest = JSON.parse(readFileSync(path.join(from, "package.json"), "utf8"));
const staged = path.join(out, "pack");
mkdirSync(staged, { recursive: true });
compileDistribution(from, path.join(staged, "dist"));
writeFileSync(path.join(staged, "package.json"), JSON.stringify(distributionManifest(manifest)));
for (const doc of ["README.md", "llms.txt"])
  copyFileSync(path.join(from, doc), path.join(staged, doc));
const { tarball } = packStaged(staged, path.join(out, "tarballs"));
const peers = Object.fromEntries(
  ["@comforge/validation", "@comforge/knowledge"].map((n) => [n, manifest.peerDependencies[n]]),
);
const last = JSON.parse(
  readFileSync(path.join(REPO, "releases/baseline/cli/npm-pin.json"), "utf8"),
).version;
for (const [arm, cli] of [
  ["base", last],
  ["candidate", `file:${path.resolve(path.join(out, "tarballs"), tarball)}`],
] as const) {
  const dir = path.join(out, arm);
  mkdirSync(dir, { recursive: true });
  const analyzers = { "ts-morph": "28.0.0", "web-tree-sitter": "0.27.2" };
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: arm,
      private: true,
      dependencies: { "@comforge/cli": cli, ...peers, ...analyzers },
    }),
  );
  const r = spawnSync("bun", ["install", "--ignore-scripts"], { cwd: dir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`install of ${arm}: ${r.stderr}`);
  const v = spawnSync(
    "node",
    [path.join(dir, "node_modules/@comforge/cli/dist/cli.js"), "--version"],
    { encoding: "utf8" },
  );
  console.log(arm, v.stdout.trim() || v.stderr.trim());
}
