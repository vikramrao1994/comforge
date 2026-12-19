// Routing plans for representative changes: what the classifier decides, at the base and at this
// head, as data. Usage: bun routing-plans.ts <checkout> <label>
import path from "node:path";
const [checkout, label] = process.argv.slice(2) as [string, string];
const { decide, loadGraph } = await import(path.join(checkout, "tooling/ci/impact.ts"));
const graph = loadGraph(checkout);
const A = "a".repeat(40);
const B = "b".repeat(40);
const cases: [string, string[], string?, string?][] = [
  ["website page", ["apps/website/app/pages/workflows.vue"]],
  ["website stylesheet the desktop window imports", ["apps/website/app/assets/css/main.css"]],
  ["documentation page", ["docs/guides/dispatcher-desktop.md"]],
  ["Mermaid diagram asset", ["docs/assets/mermaid/a.svg"]],
  ["desktop window (Vue)", ["apps/desktop/ui/views/InboxView.vue", "apps/desktop/e2e/app.spec.ts"]],
  ["desktop native (Rust)", ["apps/desktop/src-tauri/src/update.rs"]],
  ["desktop capabilities", ["apps/desktop/src-tauri/capabilities/main.json"]],
  ["desktop engine bridge", ["apps/desktop/engine/routes.ts"]],
  ["desktop lockfile", ["apps/desktop/bun.lock"]],
  ["desktop release intent", ["apps/desktop/release.json", "apps/desktop/CHANGELOG.md"]],
  ["desktop window and native, mixed", ["apps/desktop/ui/App.vue", "apps/desktop/src-tauri/src/main.rs"]],
  ["leaf package (knowledge)", ["packages/knowledge/src/search.ts"]],
  ["dispatch package", ["packages/dispatch/src/dispatcher.ts"]],
  ["core package", ["packages/core/src/index.ts"]],
  ["package manifest and changelog", ["packages/cli/package.json", "packages/cli/CHANGELOG.md"]],
  ["website and package, mixed", ["apps/website/app/pages/index.vue", "packages/mcp/src/server.ts"]],
  ["renamed out of the window", ["apps/desktop/ui/model.ts", "apps/desktop/engine/model.ts"]],
  ["release record", ["releases/desktop/0.1.1.json"]],
  ["CI classifier", ["tooling/ci/impact.ts"]],
  ["CI workflow", [".github/workflows/ci.yml"]],
  ["root lockfile", ["bun.lock"]],
  ["security policy", ["comforge.security.json"]],
  ["unknown top-level path", ["newthing/a.ts"]],
  ["unusual path", ["docs/a\nb.md"]],
  ["desktop window, pushed to main", ["apps/desktop/ui/App.vue"], "push", "refs/heads/main"],
  ["website page, schedule", ["apps/website/app/pages/index.vue"], "schedule"],
];
const rows = cases.map(([name, files, event = "pull_request", ref]) => {
  const d = decide({ event, ref, base: A, head: B, files, graph });
  return {
    change: name,
    event,
    broad: d.broad ? d.broad.slice(0, 60) : null,
    tests: d.tests.mode === "selected" ? `selected: ${[...d.tests.packages, ...(d.tests.repository ? ["tests/"] : [])].join(", ")}` : d.tests.mode,
    packageSuites: d.jobs.packageSuites.run,
    workerUser: d.jobs.workerUser.run,
    rehearsal: d.jobs.rehearsal.run,
    website: d.jobs.website.run,
    knowledgeHost: d.jobs.knowledgeHost.run,
    desktop: d.jobs.desktop.mode ?? (d.jobs.desktop.run ? "full" : "none"),
    examples: d.jobs.examples.run,
    mcpView: d.jobs.mcpView.run,
  };
});
// A missing diff, as CI reports it.
const missing = decide({ event: "pull_request", base: null, head: null, files: { unavailable: "base 000000000000 is not in this checkout (force push or shallow fetch)" }, graph });
rows.push({ change: "missing diff", event: "pull_request", broad: missing.broad, tests: missing.tests.mode, packageSuites: true, workerUser: true, rehearsal: true, website: true, knowledgeHost: true, desktop: missing.jobs.desktop.mode ?? "full", examples: true, mcpView: true });
console.log(JSON.stringify({ schema: "comforge-ci-routing-plans/v1", classifier: label, rows }, null, 1));
