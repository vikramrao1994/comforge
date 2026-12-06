/**
 * `bun tooling/route.ts "<task>"` — the routing category for a task (context/routing.json),
 * through the matcher of the published `@comforge/cli` in harness/, the one `comforge context`
 * runs. Guidance only; it grants nothing.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { HARNESS_MISSING, publishedRouting, REPO } from "./checks";

if (import.meta.main) {
  const task = process.argv.slice(2).join(" ").trim();
  if (!task) {
    console.error('usage: bun tooling/route.ts "<task>"');
    process.exit(2);
  }
  const published = await publishedRouting();
  if (!published) {
    console.error(HARNESS_MISSING);
    process.exit(2);
  }
  const raw = JSON.parse(readFileSync(path.join(REPO, "context", "routing.json"), "utf8"));
  const { manifest, issues } = published.checkManifest(raw, REPO);
  if (!manifest) {
    for (const i of issues) console.error(`${i.category ?? "(root)"}: ${i.message}`);
    process.exit(2);
  }
  const r = published.routeTask(manifest, task);
  const id = r.match?.id ?? "general";
  console.log(
    JSON.stringify(
      {
        task,
        category: id,
        ...manifest.categories[id],
        ambiguous: r.ambiguous,
        alternatives: r.alternatives,
      },
      null,
      2,
    ),
  );
}
