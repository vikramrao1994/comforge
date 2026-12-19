import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WEBSITE_SOURCES } from "../../apps/website/lib/sources";
import {
  affectedPackages,
  categorize,
  changedFiles,
  DESKTOP_WEBSITE_INPUTS,
  type Decision,
  decide,
  type Graph,
  isWebsiteSource,
  loadGraph,
  outputs,
  resolveRange,
  SCHEMA,
  summary,
} from "../../tooling/ci/impact";
import { PACKAGE_IDS } from "../../tooling/release/packages";

const REPO = path.resolve(import.meta.dir, "../..");
const GRAPH = loadGraph(REPO);
const A = "a".repeat(40);
const B = "b".repeat(40);
const pr = (files: readonly string[] | { unavailable: string }, event = "pull_request", ref?: string): Decision =>
  decide({ event, ref, base: A, head: B, files, graph: GRAPH });

/** What a decision makes each job do, in one comparable line. */
const shape = (d: Decision): { tests: string | string[]; workerUser: boolean; rehearsal: boolean; website: boolean } => ({
  tests: d.tests.mode === "selected" ? [...d.tests.packages, ...(d.tests.repository ? ["tests/"] : [])] : d.tests.mode,
  workerUser: d.jobs.workerUser.run,
  rehearsal: d.jobs.rehearsal.run,
  website: d.jobs.website.run,
});
const FULL = { tests: "full", workerUser: true, rehearsal: true, website: true };

describe("categories", () => {
  test.each([
    ["apps/website/app/pages/index.vue", "website"],
    ["apps/website/app/pages/docs/[...slug].vue", "website"],
    ["apps/website/bun.lock", "website"],
    ["wrangler.jsonc", "website"],
    ["apps/website/lib/sources.ts", "shared"],
    ["apps/knowledge-mcp/src/mcp.ts", "knowledge-host"],
    ["apps/knowledge-mcp/bun.lock", "knowledge-host"],
    ["apps/desktop/engine/routes.ts", "desktop"],
    ["apps/desktop/src-tauri/Cargo.lock", "desktop"],
    ["apps/other/index.ts", "unknown"],
    ["packages/core/src/index.ts", "package"],
    ["packages/cli/README.md", "package"],
    ["packages/unknown/src/index.ts", "unknown"],
    ["packages/README.md", "unknown"],
    ["tests/cli/contracts.test.ts", "package-tests"],
    ["tests/release/release.test.ts", "shared"],
    ["tests/ci/impact.test.ts", "shared"],
    ["docs/reference/cli.md", "docs"],
    ["README.md", "docs"],
    ["skills/comforge-lifecycle/SKILL.md", "knowledge"],
    ["context/routing.json", "knowledge"],
    [".claude/skills/comforge-lifecycle/SKILL.md", "knowledge"],
    [".claude/settings.json", "shared"],
    ["CLAUDE.md", "knowledge"],
    ["examples/typescript/secure-agent-workflow/src/check.ts", "examples"],
    ["examples/typescript/README.md", "examples"],
    ["examples/core-consumer/src/main.ts", "shared"],
    ["evidence/benchmarks/summary.json", "benchmarks"],
    ["benchmarks/experiments/e2e-001/runner.ts", "benchmarks"],
    ["release-intents/next.md", "release-intent"],
    ["releases/records/cli/0.18.0.json", "release"],
    ["package.json", "shared"],
    ["bun.lock", "shared"],
    ["biome.json", "shared"],
    ["comforge.config.json", "shared"],
    ["comforge.architecture.json", "shared"],
    ["docs/comforge.config.json", "docs"],
    [".github/workflows/ci.yml", "shared"],
    [".github/rulesets/protect-main.json", "shared"],
    ["harness/package.json", "shared"],
    ["tooling/ci/impact.ts", "shared"],
    ["tooling/benchmarks/guided.ts", "shared"],
    ["examples/core-consumer/index.ts", "shared"],
    [".husky/pre-push", "shared"],
    ["something-new.txt", "unknown"],
    ["newdir/file.ts", "unknown"],
  ])("%s is %s", (file, category) => {
    expect(categorize(file).category).toBe(category as never);
  });

  test("a path that is not an ordinary repository path is unknown, whatever it resembles", () => {
    for (const file of [
      "docs/$(curl evil).md",
      "docs/a;rm -rf.md",
      "docs/`id`.md",
      "docs/a\nb.md",
      "docs/a\tb.md",
      "docs/../package.json",
      "docs/./a.md",
      "docs/a.md/",
      "-rf",
      "/etc/passwd",
      "docs//a.md",
      "docs/'quote'.md",
      'docs/"quote".md',
      "docs/a|b.md",
      "docs/a&b.md",
      "docs/a>b.md",
      `docs/${"$"}{{ github.token }}.md`,
      "",
    ])
      expect([file, categorize(file).category]).toEqual([file, "unknown"]);
  });

  test("every top-level entry of the repository has a category of its own", () => {
    const tracked = spawnSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8", maxBuffer: 1 << 28 })
      .stdout.split("\0")
      .filter(Boolean);
    expect(tracked.length).toBeGreaterThan(500);
    const unknown = [...new Set(tracked.filter((f) => categorize(f).category === "unknown").map((f) => f.split("/")[0]))];
    // A tracked path the classifier does not know runs everything. That is safe, and it is also
    // a sign the table needs a row: add one here deliberately.
    expect(unknown).toEqual([]);
  });
});

describe("dependency graph", () => {
  test("is read from the registry and every manifest field, optional integrations included", () => {
    expect(GRAPH.core).toEqual([]);
    expect(GRAPH.github).toEqual(["core"]);
    expect([...GRAPH.cli].sort()).toEqual(["artifacts", "core", "dispatch", "github", "knowledge", "ledger", "validation"]);
    expect([...GRAPH.dispatch].sort()).toEqual(["core", "ledger"]);
    expect([...GRAPH.mcp].sort()).toEqual(["artifacts", "cli", "core", "dispatch", "github", "knowledge", "ledger"]);
  });
  test("covers every @comforge import in package source", () => {
    for (const id of PACKAGE_IDS) {
      const src = path.join(REPO, "packages", id, "src");
      const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|tsx|mts)$/.test(f));
      const imported = new Set<string>();
      for (const f of files)
        for (const m of readFileSync(path.join(src, f), "utf8").matchAll(/(?:from|import\()\s*["']@comforge\/([a-z]+)(?:\/[^"']*)?["']/g))
          if ((PACKAGE_IDS as readonly string[]).includes(m[1] as string) && m[1] !== id) imported.add(m[1] as string);
      for (const dep of imported) expect([id, dep, GRAPH[id].includes(dep as never)]).toEqual([id, dep, true]);
    }
  });
  test("dependents are transitive", () => {
    expect(affectedPackages(["core"], GRAPH)).toEqual(["core", "github", "dispatch", "cli", "mcp"]);
    expect(affectedPackages(["ledger"], GRAPH)).toEqual(["ledger", "dispatch", "cli", "mcp"]);
    expect(affectedPackages(["dispatch"], GRAPH)).toEqual(["dispatch", "cli", "mcp"]);
    expect(affectedPackages(["validation"], GRAPH)).toEqual(["validation", "cli", "mcp"]);
    expect(affectedPackages(["mcp"], GRAPH)).toEqual(["mcp"]);
    const chain = { ...GRAPH, core: [], github: ["core"], ledger: ["github"], dispatch: [], cli: ["ledger"], mcp: [] } as Graph;
    expect(affectedPackages(["core"], chain)).toEqual(["core", "github", "ledger", "cli"]);
  });
});

describe("routing decisions", () => {
  test("website only: no library job does work, the site is built", () => {
    const d = pr(["apps/website/app/pages/index.vue", "apps/website/app/assets/css/main.css", "apps/website/bun.lock"]);
    expect(shape(d)).toEqual({ tests: "none", workerUser: false, rehearsal: false, website: true });
    expect(d.broad).toBeNull();
  });
  test("one leaf package: its suite and its dependents', no website", () => {
    const d = pr(["packages/mcp/src/server.ts", "packages/mcp/test/server.test.ts"]);
    expect(shape(d)).toEqual({ tests: ["mcp", "tests/"], workerUser: false, rehearsal: true, website: false });
    expect(d.deployment.eligible).toBe(false);
  });
  test("a package with dependents selects them too", () => {
    const d = pr(["packages/ledger/src/store.ts"]);
    expect(shape(d)).toEqual({ tests: ["ledger", "dispatch", "cli", "mcp", "tests/"], workerUser: true, rehearsal: true, website: false });
    expect(d.packages).toEqual({ changed: ["ledger"], affected: ["ledger", "dispatch", "cli", "mcp"] });
  });
  test("a package's consumer suite counts as that package", () => {
    expect(shape(pr(["tests/mcp/consumerInstall.test.ts"])).tests).toEqual(["mcp", "tests/"]);
  });
  test("a package manifest or changelog is also a website source", () => {
    expect(shape(pr(["packages/mcp/package.json"]))).toEqual({
      tests: ["mcp", "tests/"],
      workerUser: false,
      rehearsal: true,
      website: true,
    });
    expect(pr(["packages/mcp/CHANGELOG.md"]).jobs.website.run).toBe(true);
  });
  test("public documentation: repository suites and the site, no package suite or rehearsal", () => {
    const d = pr(["docs/guides/secure-agent-changes.md"]);
    expect(shape(d)).toEqual({ tests: ["tests/"], workerUser: false, rehearsal: false, website: true });
  });
  test("a TypeScript example only: its own job and the repository suites, no package suite or site", () => {
    const d = pr(["examples/typescript/secure-agent-workflow/src/check.ts", "examples/typescript/README.md"]);
    expect(shape(d)).toEqual({ tests: ["tests/"], workerUser: false, rehearsal: false, website: false });
    expect(d.jobs.examples.run).toBe(true);
    expect(d.broad).toBeNull();
  });
  test("examples are isolated: no package source or package suite reads examples/typescript", () => {
    const listed = spawnSync("git", ["ls-files", "-z", "--", "packages", ...PACKAGE_IDS.map((id) => `tests/${id}`)], { cwd: REPO, encoding: "utf8" });
    const readers = listed.stdout
      .split("\0")
      .filter((f) => f && /\.(ts|mjs|js|json)$/.test(f))
      .filter((f) => readFileSync(path.join(REPO, f), "utf8").includes("examples/typescript"));
    expect(readers).toEqual([]);
    for (const dir of readdirSync(path.join(REPO, "examples/typescript"), { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const manifest = JSON.parse(readFileSync(path.join(REPO, "examples/typescript", dir.name, "package.json"), "utf8"));
      for (const version of Object.values({ ...manifest.dependencies, ...manifest.devDependencies }) as string[]) expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
  test("the examples job is off for a package change: examples pin published releases", () => {
    expect(pr(["packages/validation/src/security/engine.ts"]).jobs.examples.run).toBe(false);
    expect(pr(["bun.lock"]).jobs.examples.run).toBe(true);
  });
  test("the review dashboard job runs where @comforge/mcp is affected, and for a broad change", () => {
    expect(pr(["packages/mcp/views/review-dashboard/view.ts"]).jobs.mcpView.run).toBe(true);
    // Every package feeds @comforge/cli, which @comforge/mcp depends on.
    expect(pr(["packages/core/src/review.ts"]).jobs.mcpView.run).toBe(true);
    expect(pr(["docs/reference/mcp.md"]).jobs.mcpView.run).toBe(false);
    expect(pr(["apps/website/app/app.vue"]).jobs.mcpView.run).toBe(false);
    expect(pr(["tooling/apps/viewCheck.ts"]).jobs.mcpView.run).toBe(true);
  });
  test("internal knowledge only: repository suites, nothing else", () => {
    const d = pr(["skills/contributor-testing/SKILL.md", "context/routing.json", "CLAUDE.md"]);
    expect(shape(d)).toEqual({ tests: ["tests/"], workerUser: false, rehearsal: false, website: false });
  });
  test("a release intent alone: the release plan is rehearsed, no package suite runs", () => {
    expect(shape(pr(["release-intents/mcp-fix.md"]))).toEqual({ tests: ["tests/"], workerUser: false, rehearsal: true, website: false });
  });
  test("a package change with its release intent stays selected", () => {
    expect(shape(pr(["release-intents/mcp-fix.md", "packages/mcp/src/server.ts", "packages/mcp/CHANGELOG.md"]))).toEqual({
      tests: ["mcp", "tests/"],
      workerUser: false,
      rehearsal: true,
      website: true,
    });
  });
  test("benchmark evidence the site shows rebuilds the site", () => {
    expect(shape(pr(["evidence/benchmarks/summary.json"]))).toEqual({
      tests: ["tests/"],
      workerUser: false,
      rehearsal: false,
      website: true,
    });
  });
  test("knowledge host only: its own job, no package or repository suite, no site", () => {
    const d = pr(["apps/knowledge-mcp/src/mcp.ts", "apps/knowledge-mcp/bun.lock", "apps/knowledge-mcp/wrangler.jsonc"]);
    expect(d.categories).toEqual({ "knowledge-host": 3 });
    expect(shape(d)).toEqual({ tests: "none", workerUser: false, rehearsal: false, website: false });
    expect(d.jobs.knowledgeHost.run).toBe(true);
    expect(d.jobs.packageSuites.run).toBe(false);
  });
  test("desktop application only: its own job, no package or repository suite, no site", () => {
    const d = pr(["apps/desktop/engine/routes.ts", "apps/desktop/src-tauri/src/main.rs", "apps/desktop/bun.lock"]);
    expect(d.categories).toEqual({ desktop: 3 });
    expect(shape(d)).toEqual({ tests: "none", workerUser: false, rehearsal: false, website: false });
    expect(d.jobs.desktop.run).toBe(true);
    expect(d.jobs.knowledgeHost.run).toBe(false);
    expect(d.jobs.packageSuites.run).toBe(false);
  });
  test("the desktop application runs for the website files it imports, and not for packages, docs or other website files", () => {
    // It bundles the published packages its lockfile pins, never the workspace.
    for (const files of [
      ["packages/dispatch/src/dispatcher.ts"],
      ["packages/cli/src/cli.ts"],
      ["docs/guides/local-dispatch.md"],
      ["apps/website/app/app.vue"],
      ["apps/knowledge-mcp/src/mcp.ts"],
    ])
      expect([files[0], pr(files).jobs.desktop.run]).toEqual([files[0], false]);
    for (const file of DESKTOP_WEBSITE_INPUTS) {
      expect(existsSync(file)).toBe(true);
      const d = pr([file]);
      expect([file, d.jobs.desktop.run, d.jobs.website.run]).toEqual([file, true, true]);
    }
    // A broad change (tooling, a workflow) runs it like every other job.
    expect(pr([".github/workflows/ci.yml"]).jobs.desktop.run).toBe(true);
  });
  test("the knowledge host runs for its corpus (docs/) and not for packages, the website or other knowledge", () => {
    expect(pr(["docs/decisions/0001-deterministic-governance.md"]).jobs.knowledgeHost.run).toBe(true);
    for (const files of [["packages/knowledge/src/search.ts"], ["apps/website/app/app.vue"], ["skills/a/SKILL.md"], ["release-intents/a.json"]])
      expect([files[0], pr(files).jobs.knowledgeHost.run]).toEqual([files[0], false]);
    // The corpus policy is a root comforge.*.json: shared, so everything runs, the host included.
    expect(pr(["comforge.knowledge.json"]).jobs.knowledgeHost.run).toBe(true);
  });
  test("knowledge host deployment eligibility: every push to main, never a pull request", () => {
    expect(pr(["apps/knowledge-mcp/src/mcp.ts"], "push", "refs/heads/main").knowledgeHostDeployment.eligible).toBe(true);
    expect(pr(["docs/a.md"], "push", "refs/heads/main").knowledgeHostDeployment.eligible).toBe(true);
    // A non-document revision still deploys, so the served revision can equal main.
    expect(pr(["apps/website/app/app.vue"], "push", "refs/heads/main").knowledgeHostDeployment).toEqual({
      eligible: true,
      reason: "main changed no knowledge host file and no corpus document: a new revision, same content",
    });
    expect(pr(["apps/knowledge-mcp/src/mcp.ts"]).knowledgeHostDeployment.eligible).toBe(false);
  });
  test("mixed website and package: the union", () => {
    const d = pr(["apps/website/app/pages/index.vue", "packages/mcp/src/server.ts"]);
    expect(shape(d)).toEqual({ tests: ["mcp", "tests/"], workerUser: false, rehearsal: true, website: true });
  });
  test("core changes everything that depends on it; with one more leaf that is every package", () => {
    expect(shape(pr(["packages/core/src/index.ts"])).tests).toEqual(["core", "github", "dispatch", "cli", "mcp", "tests/"]);
    const all = pr([
      "packages/core/src/a.ts",
      "packages/ledger/src/a.ts",
      "packages/knowledge/src/a.ts",
      "packages/validation/src/a.ts",
      "packages/artifacts/src/a.ts",
    ]);
    expect(all.tests.mode).toBe("full");
  });

  test.each([
    ["the root lockfile", ["bun.lock"]],
    ["the root manifest", ["package.json"]],
    ["a workflow", [".github/workflows/ci.yml"]],
    ["the ruleset", [".github/rulesets/protect-main.json"]],
    ["the harness", ["harness/bun.lock"]],
    ["the classifier itself", ["tooling/ci/impact.ts"]],
    ["release tooling", ["tooling/release/release.ts"]],
    ["a release record", ["releases/records/mcp/0.12.0.json"]],
    ["a cross-cutting suite", ["tests/repository/validators.test.ts"]],
    ["an example consumer", ["examples/core-consumer/package.json"]],
    ["agent permissions", [".claude/settings.json"]],
    ["the website's source list", ["apps/website/lib/sources.ts"]],
    ["an unknown path", ["mystery/file"]],
    ["a narrow change beside one unknown path", ["apps/website/app/app.vue", "mystery/file"]],
    ["a narrow change beside an unusual path", ["docs/a.md", "docs/$(id).md"]],
  ])("%s runs everything", (_name, files) => {
    const d = pr(files);
    expect(shape(d)).toEqual(FULL);
    expect(d.broad).not.toBeNull();
  });

  test.each([
    ["schedule"],
    ["workflow_dispatch"],
    ["merge_group"],
    ["release"],
    ["pull_request_target"],
    ["workflow_run"],
    [""],
  ])("event %p runs everything, whatever changed", (event) => {
    const d = pr(["apps/website/app/app.vue"], event);
    expect(shape(d)).toEqual(FULL);
    expect(d.deployment.eligible).toBe(false);
  });

  test("a diff that could not be read, or is empty, runs everything", () => {
    expect(shape(pr({ unavailable: "base is not in this checkout" }))).toEqual(FULL);
    expect(pr({ unavailable: "base is not in this checkout" }).broad).toBe("base is not in this checkout");
    expect(shape(pr([]))).toEqual(FULL);
  });

  test("deployment eligibility needs a push to main that changed a website source; it authorizes nothing", () => {
    const site = ["apps/website/app/app.vue"];
    expect(pr(site, "push", "refs/heads/main").deployment.eligible).toBe(true);
    expect(pr(site, "pull_request", "refs/pull/1/merge").deployment.eligible).toBe(false);
    expect(pr(site, "push", "refs/heads/feature").deployment.eligible).toBe(false);
    expect(pr(["packages/mcp/src/server.ts"], "push", "refs/heads/main").deployment).toEqual({
      eligible: false,
      reason: "main changed no website source",
    });
    expect(pr(["skills/a/SKILL.md"], "push", "refs/heads/main").deployment.eligible).toBe(false);
    // Unverified is never "not needed": a broad change on main assumes the site may have changed.
    expect(pr(["mystery"], "push", "refs/heads/main").deployment.eligible).toBe(true);
  });

  test("a push to main is the release boundary: every suite runs, the website only for its sources", () => {
    const pkg = pr(["packages/mcp/src/server.ts"], "push", "refs/heads/main");
    expect(shape(pkg)).toEqual({ tests: "full", workerUser: true, rehearsal: true, website: false });
    expect(pkg.tests.reason).toContain("release boundary");
    const site = pr(["apps/website/app/app.vue"], "push", "refs/heads/main");
    expect(shape(site)).toEqual(FULL);
    // A push to another branch is narrowed as usual.
    expect(shape(pr(["apps/website/app/app.vue"], "push", "refs/heads/feature")).tests).toBe("none");
  });

  test("the package security and public-API suites run for every package change and only skip for none", () => {
    for (const id of PACKAGE_IDS) expect([id, pr([`packages/${id}/src/a.ts`]).jobs.packageSuites.run]).toEqual([id, true]);
    expect(pr(["tests/cli/contracts.test.ts"]).jobs.packageSuites.run).toBe(true);
    for (const files of [["apps/website/app/app.vue"], ["docs/a.md"], ["skills/a/SKILL.md"], ["release-intents/a.json"], ["evidence/benchmarks/a.json"]])
      expect([files[0], pr(files).jobs.packageSuites.run]).toEqual([files[0], false]);
    expect(pr(["bun.lock"]).jobs.packageSuites.run).toBe(true);
    expect(pr(["apps/website/a.vue"], "schedule").jobs.packageSuites.run).toBe(true);
  });

  test("every skip carries its reason, and the decision is deterministic", () => {
    const d = pr(["apps/website/app/app.vue"]);
    for (const reason of [d.tests.reason, d.jobs.workerUser.reason, d.jobs.rehearsal.reason, d.jobs.website.reason, d.deployment.reason])
      expect(reason.length).toBeGreaterThan(10);
    expect(JSON.stringify(pr(["b/x", "apps/website/a", "apps/website/a"]))).toBe(JSON.stringify(pr(["apps/website/a", "b/x"])));
    expect(d.schema).toBe(SCHEMA);
  });

  test("outputs are single lines; the test plan holds registry ids only, never a path", () => {
    const d = pr(["packages/mcp/src/a b.ts", "docs/x|y.md", "packages/mcp/src/server.ts"]);
    const out = outputs(d);
    for (const [key, value] of Object.entries(out)) expect([key, /[\r\n]/.test(value)]).toEqual([key, false]);
    expect(JSON.parse(out["test-plan"] as string)).toEqual({ mode: "full", packages: [...PACKAGE_IDS], repository: true });
    const narrow = outputs(pr(["packages/mcp/src/server.ts"]));
    expect(JSON.parse(narrow["test-plan"] as string)).toEqual({ mode: "selected", packages: ["mcp"], repository: true });
    expect(narrow).toMatchObject({ tests: "selected", "worker-user": "false", rehearsal: "true", website: "false" });
    expect(summary(d)).toContain("| Job | Runs | Why |");
  });

  test("the impact job declares every output the classifier writes", () => {
    // An undeclared output reaches other jobs as an empty string, which they read as "run in full".
    const ci = readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8");
    const start = ci.indexOf("\n  impact:\n");
    const job = ci.slice(start, ci.indexOf("\n    steps:", start));
    const declared = [...job.matchAll(/^ {6}([a-z-]+): \$\{\{ steps\.classify\.outputs\.([a-z-]+) \}\}$/gm)].map(([, name, source]) => {
      expect(name).toBe(source as string);
      return name;
    });
    expect(declared.sort()).toEqual(Object.keys(outputs(pr(["docs/a.md"]))).sort());
  });
});

describe("the website's sources", () => {
  test("match the paths they name", () => {
    for (const file of [
      "apps/website/app/app.vue",
      "docs/reference/cli.md",
      "evidence/benchmarks/a/b.json",
      "releases/records/cli/0.1.0.json",
      "packages/cli/package.json",
      "packages/cli/CHANGELOG.md",
      "tooling/benchmarks/guided.ts",
      "tooling/brand/brand.ts",
      "wrangler.jsonc",
      ".node-version",
      ".github/workflows/ci.yml",
    ])
      expect([file, isWebsiteSource(file)]).toEqual([file, true]);
    for (const file of ["packages/cli/src/package.json", "packages/cli/src/index.ts", "tooling/benchmarks/measure.ts", "skills/a/SKILL.md", "xdocs/a.md"])
      expect([file, isWebsiteSource(file)]).toEqual([file, false]);
  });
  test("every source outside apps/website is something the sync script actually reads", () => {
    const sync = readFileSync(path.join(REPO, "apps/website/scripts/sync.ts"), "utf8");
    // The repository directories sync.ts reads, by its own path literals.
    for (const literal of ['walk("docs"', '"evidence/benchmarks/', '"releases"', '"packages"', "tooling/benchmarks/guided"])
      expect([literal, sync.includes(literal)]).toEqual([literal, true]);
    // The palette reaches the site through the diagram configuration, not sync.ts itself.
    const diagrams = readFileSync(path.join(REPO, "apps/website/lib/diagrams.ts"), "utf8");
    expect(diagrams.includes('from "../../../tooling/brand/brand"')).toBe(true);
    // The site's own @comforge dependency is a published version from its own lockfile, never
    // the workspace: a package source change cannot change the site.
    const site = JSON.parse(readFileSync(path.join(REPO, "apps/website/package.json"), "utf8")) as Record<string, Record<string, string>>;
    for (const field of ["dependencies", "devDependencies"])
      for (const [name, version] of Object.entries(site[field] ?? {}))
        if (name.startsWith("@comforge/")) expect([name, /^\d+\.\d+\.\d+$/.test(version)]).toEqual([name, true]);
    expect(
      WEBSITE_SOURCES.filter((s) => !s.startsWith("apps/website"))
        .map((s) => s.split("/")[0])
        .sort(),
    ).toEqual([".github", ".node-version", "docs", "evidence", "packages", "packages", "releases", "releases", "tooling", "tooling", "wrangler.jsonc"].sort());
  });
});

describe("documentation", () => {
  test("the Cloudflare build watch paths in docs/contributing/ci.md are the website's sources", () => {
    const doc = readFileSync(path.join(REPO, "docs/contributing/ci.md"), "utf8");
    const block = doc.slice(doc.indexOf("### Operator action: Cloudflare build watch paths")).match(/```text\n([\s\S]*?)```/);
    expect(block?.[1]?.trim().split("\n")).toEqual([...WEBSITE_SOURCES]);
  });
});

describe("isolation the narrowing relies on", () => {
  // Tracked and new (not ignored) files, so a reader added in the working tree fails here before
  // it is committed, not only in the next full run.
  const sources = (dirs: string[]) =>
    spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...dirs], {
      cwd: REPO,
      encoding: "utf8",
      maxBuffer: 1 << 28,
    })
      .stdout.split("\0")
      .filter((f) => /\.(ts|tsx|mts|mjs|js|sh)$/.test(f));

  test("website only skips the library: nothing outside apps/website reads it, except declared files", () => {
    const readers = sources(["packages", "tests", "tooling", "benchmarks", "examples"]).filter((f) =>
      readFileSync(path.join(REPO, f), "utf8").includes("apps/website"),
    );
    // Each of these runs in job `checks`, which a website change still triggers, or only names
    // website paths as fixtures: the classifier and the routing tests (fixtures, sources.ts), the
    // workflow policy test (sources.ts), the brand check and the knowledge validator, which
    // reads the site's document selection (both in `bun run validate`). The docs inventory
    // (tooling/docs/inventory.ts) imports the site's pure route function; it is an evidence tool
    // that no CI job runs, so nothing narrowed away depends on it.
    const declared = [
      "tests/ci/deployment.test.ts",
      "tests/ci/gate.test.ts",
      "tests/ci/impact.test.ts",
      "tests/release/workflowPolicy.test.ts",
      "tooling/brand/brand.ts",
      "tooling/ci/impact.ts",
      "tooling/docs/inventory.ts",
      "tooling/knowledge.ts",
    ];
    expect(readers.filter((f) => !declared.includes(f))).toEqual([]);
  });

  test("knowledge host only skips the library: nothing outside apps/knowledge-mcp reads it, except the routing files", () => {
    const readers = sources(["packages", "tests", "tooling", "benchmarks", "examples", "apps/website"]).filter((f) =>
      readFileSync(path.join(REPO, f), "utf8").includes("apps/knowledge-mcp"),
    );
    const declared = ["tests/ci/gate.test.ts", "tests/ci/impact.test.ts", "tests/release/workflowPolicy.test.ts", "tooling/ci/impact.ts"];
    expect(readers.filter((f) => !declared.includes(f))).toEqual([]);
  });

  test("the knowledge host reads no workspace source: published packages and its own files only", () => {
    const host = sources(["apps/knowledge-mcp"]).filter((f) => !f.includes("/node_modules/"));
    const climbers = host.filter((f) => {
      const text = readFileSync(path.join(REPO, f), "utf8");
      return /from\s+["'](?:\.\.\/){2,}(?:\.\.\/)?(?:packages|tooling|tests|harness|benchmarks)\//.test(text);
    });
    expect(climbers).toEqual([]);
    const manifest = JSON.parse(readFileSync(path.join(REPO, "apps/knowledge-mcp/package.json"), "utf8"));
    for (const field of ["dependencies", "devDependencies"])
      for (const [name, version] of Object.entries(manifest[field] ?? {}) as [string, string][])
        expect([name, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/.test(version)]).toEqual([name, true]);
  });

  test("docs only skips package suites: no package test reaches outside its package, except the examples", () => {
    const climbers = sources(PACKAGE_IDS.map((id) => `packages/${id}/test`)).filter((f) => {
      const text = readFileSync(path.join(REPO, f), "utf8");
      return [...text.matchAll(/import\.meta\.dir[^\n]*?((?:\.\.\/){3,})([A-Za-z.]*)/g)].some((m) => m[2] !== "examples");
    });
    expect(climbers).toEqual([]);
  });
});

describe("reading the change from git", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ci-impact-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const env: Record<string, string | undefined> = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_") && !key.startsWith("GIT_CONFIG_")) delete env[key];
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd: dir,
      encoding: "utf8",
      env,
    });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };

  git("init", "-q", "-b", "main");
  write("docs/a.md", "a\n".repeat(40));
  write("packages/core/src/index.ts", "export {};\n");
  write("apps/website/app/app.vue", "<template />\n");
  const root = commit("root");
  git("checkout", "-q", "-b", "feature");
  mkdirSync(path.join(dir, "skills"));
  git("mv", "docs/a.md", "skills/a.md");
  git("rm", "-q", "packages/core/src/index.ts");
  write("apps/website/app/app.vue", "<template><p /></template>\n");
  write("docs/odd $(name).md", "x\n");
  const feature = commit("feature");
  git("checkout", "-q", "main");
  write("README.md", "main moved on\n");
  const mainTip = commit("main");

  test("renames report both paths, deletions and unusual names survive", () => {
    expect([...(changedFiles(dir, root, feature) as string[])].sort()).toEqual([
      "apps/website/app/app.vue",
      "docs/a.md",
      "docs/odd $(name).md",
      "packages/core/src/index.ts",
      "skills/a.md",
    ]);
  });
  test("a pull request is compared from its merge base, so the base branch's own changes do not count", () => {
    expect(resolveRange(dir, { event: "pull_request", before: mainTip, after: feature })).toEqual({ base: root, head: feature });
  });
  test("a push is compared with the commit before it", () => {
    expect(resolveRange(dir, { event: "push", before: root, after: mainTip })).toEqual({ base: root, head: mainTip });
  });
  test.each([
    ["a new branch", { event: "push", before: "0".repeat(40), after: feature }, "new branch"],
    ["a force push", { event: "push", before: feature, after: mainTip }, "force push"],
    ["a base that was never fetched", { event: "pull_request", before: "c".repeat(40), after: feature }, "not in this checkout"],
    ["a head that was never fetched", { event: "pull_request", before: root, after: "c".repeat(40) }, "not in this checkout"],
    ["a base that is not a commit id", { event: "pull_request", before: "main; echo x", after: feature }, "not a full SHA"],
    ["a head that is an option", { event: "push", before: root, after: "--output=/tmp/x" }, "not a full SHA"],
    ["no base at all", { event: "pull_request", after: feature }, "not a full SHA"],
    ["a schedule", { event: "schedule", before: root, after: mainTip }, "always runs everything"],
  ])("%s cannot be narrowed", (_name, ctx, why) => {
    const range = resolveRange(dir, ctx);
    expect("unavailable" in range && range.unavailable).toContain(why);
  });
  test("unrelated histories have no merge base", () => {
    git("checkout", "-q", "--orphan", "island");
    write("x.txt", "x\n");
    const island = commit("island");
    git("checkout", "-q", "main");
    const range = resolveRange(dir, { event: "pull_request", before: mainTip, after: island });
    expect("unavailable" in range && range.unavailable).toContain("no merge base");
  });
});

describe("the classifier as CI runs it", () => {
  const run = (env: Record<string, string>, args: string[] = []) => {
    const out = path.join(mkdtempSync(path.join(tmpdir(), "ci-impact-out-")), "github-output");
    writeFileSync(out, "");
    const r = spawnSync("bun", [path.join(REPO, "tooling/ci/impact.ts"), "--json", ...args], {
      cwd: REPO,
      encoding: "utf8",
      env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: "", CI_EVENT: "", ...env },
    });
    const written = Object.fromEntries(
      readFileSync(out, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    rmSync(path.dirname(out), { recursive: true, force: true });
    return { status: r.status, decision: JSON.parse(r.stdout) as Decision, written };
  };
  test("a manual run is full and writes every output", () => {
    const r = run({ CI_EVENT: "workflow_dispatch" });
    expect(r.status).toBe(0);
    expect(r.decision.tests.mode).toBe("full");
    expect(Object.keys(r.written).sort()).toEqual([
      "decision",
      "desktop",
      "examples",
      "knowledge-host",
      "mcp-view",
      "package-suites",
      "rehearsal",
      "test-plan",
      "tests",
      "website",
      "worker-user",
    ]);
    expect(r.written).toMatchObject({
      tests: "full",
      "package-suites": "true",
      rehearsal: "true",
      website: "true",
      "knowledge-host": "true",
      desktop: "true",
      "mcp-view": "true",
      "worker-user": "true",
    });
    expect(JSON.parse(r.written.decision as string)).toEqual(r.decision);
  });
  test("hostile event values are data: the run is full and nothing is executed", () => {
    const marker = path.join(tmpdir(), `ci-impact-marker-${process.pid}`);
    const r = run({ CI_EVENT: "pull_request", CI_PR_BASE: `$(touch ${marker})`, CI_PR_HEAD: `; touch ${marker}` });
    expect(r.status).toBe(0);
    expect(r.decision.tests.mode).toBe("full");
    expect(r.decision.broad).toContain("not a full SHA");
    expect(spawnSync("test", ["-e", marker]).status).toBe(1);
  });
  test("this repository's own last commit classifies without error", () => {
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).stdout.trim();
    const parent = spawnSync("git", ["rev-parse", "HEAD^"], { cwd: REPO, encoding: "utf8" }).stdout.trim();
    const r = run({ CI_EVENT: "push", CI_PUSH_BEFORE: parent, CI_PUSH_AFTER: head, CI_REF: "refs/heads/main" });
    expect(r.status).toBe(0);
    expect(r.decision.changed).toBeGreaterThan(0);
    expect(r.decision.base).toBe(parent);
  });
});
