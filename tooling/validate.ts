/**
 * `bun run validate [routing|skills|docs|boundaries|harness|disclosure|reference|invented|versions|recipes|examples|snippets|pages|benchmarks|capabilities|links|excerpts|brand|demos|knowledge|enforcement|architecture|hygiene|security ...]`
 * — the repository validators (all of them without arguments). Exit 0 only when every selected
 * check is clean.
 */

import { checkBrand } from "./brand/brand";
import { checkDiagrams } from "./brand/diagrams";
import { checkBoundaries, checkDocs, checkHarness, checkRouting, checkSkills } from "./checks";
import { checkDemos, checkExcerpts } from "./demos/demos";
import { scan } from "./disclosure";
import { checkCapabilities } from "./docs/capabilities";
import {
  checkBenchmarks,
  checkInvented,
  checkRecipes,
  checkReference,
  checkVersions,
} from "./docs/checks";
import { checkExamples } from "./docs/examples";
import { checkLinks } from "./docs/links";
import { checkPages } from "./docs/pages";
import { checkSnippets } from "./docs/snippets";
import { checkArchitecture, checkEnforcement, checkHygiene, checkSecurity } from "./enforcement";
import { checkKnowledge } from "./knowledge";

export const CHECKS: Record<string, () => string[] | Promise<string[]>> = {
  routing: checkRouting,
  skills: checkSkills,
  docs: checkDocs,
  boundaries: checkBoundaries,
  harness: checkHarness,
  disclosure: () => {
    const r = scan();
    return [
      ...r.findings.map((f) => `${f.file}:${f.line} ${f.rule}`),
      ...r.unusedAllowances.map((a) => `unused allowance ${a.path} ${a.rule}`),
    ];
  },
  reference: checkReference,
  invented: checkInvented,
  versions: checkVersions,
  recipes: checkRecipes,
  examples: () => checkExamples(),
  snippets: checkSnippets,
  // docs/pages.json: every page placed and typed; guides keep the template; no anchor is lost.
  pages: checkPages,
  benchmarks: checkBenchmarks,
  capabilities: checkCapabilities,
  links: checkLinks,
  excerpts: checkExcerpts,
  brand: () => [...checkBrand(), ...checkDiagrams()],
  // Re-records every terminal demo (needs the harness: bun run harness:install).
  demos: () => checkDemos(),
  // The canonical knowledge manifest against the corpus the published harness discovers.
  knowledge: () => checkKnowledge(Object.keys(CHECKS)),
  // The invariant → enforcement map names only enforcement that exists, and every validator.
  enforcement: () => checkEnforcement(Object.keys(CHECKS)),
  // Package boundaries, judged by the published `comforge architecture validate`.
  architecture: () => checkArchitecture(),
  // Governance entry points, immutable records, harness pin drift, file size: published hygiene.
  hygiene: () => checkHygiene(),
  // Agent settings, MCP, workflows, manifests and secrets over the whole tree, with the baseline.
  security: () => checkSecurity(),
};
async function main() {
  const selected = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CHECKS);
  let failed = 0;
  for (const name of selected) {
    const check = CHECKS[name];
    if (!check) {
      console.error(`unknown check ${name}; one of ${Object.keys(CHECKS).join(", ")}`);
      process.exit(2);
    }
    const problems = await check();
    console.log(
      `${problems.length === 0 ? "PASS" : "FAIL"} ${name}${problems.length ? ` (${problems.length})` : ""}`,
    );
    for (const p of problems) console.log(`  ${p}`);
    if (problems.length) failed += 1;
  }
  process.exit(failed ? 1 : 0);
}
if (import.meta.main) await main();
