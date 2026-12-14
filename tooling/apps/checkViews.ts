/**
 * `bun tooling/apps/checkViews.ts [--out DIR]` — every MCP Apps View in Chromium: the review
 * dashboard (viewCheck.ts) and the knowledge explorer (explorerCheck.ts), one after the other. With
 * `--out`, each writes its evidence into a directory of its own under DIR. CI job `mcp-view`.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

const at = process.argv.indexOf("--out");
const out = at > 0 ? path.resolve(process.argv[at + 1] as string) : null;
let failed = false;
for (const [script, dir] of [
  ["viewCheck.ts", "review-dashboard"],
  ["explorerCheck.ts", "knowledge-explorer"],
] as const) {
  const r = spawnSync(
    process.execPath,
    [path.join(import.meta.dir, script), ...(out ? ["--out", path.join(out, dir)] : [])],
    { stdio: "inherit" },
  );
  if (r.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
