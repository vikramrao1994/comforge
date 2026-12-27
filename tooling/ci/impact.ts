/**
 * `bun tooling/ci/impact.ts` — the one impact classifier for CI (.github/workflows/ci.yml).
 *
 * It turns "what changed" into "which jobs must do real work, and why". The decision
 * (`comforge-ci-impact/v1`) is deterministic: the same event and the same two commits always give
 * the same bytes. Rules, in order of precedence:
 *
 * - Anything the classifier cannot prove narrow is broad. An unknown path, an unusual path, a
 *   missing or unrelated base commit, a new branch, an event other than a pull request or a
 *   push, or any error: every job runs. It never narrows on doubt.
 * - Changed paths are data. They come from `git diff -z`, are never interpolated into a shell,
 *   and reach other jobs only as a JSON plan of package ids from the registry.
 * - A pull request is also judged by the classifier of its base branch (`--trusted-base`): where
 *   that one calls the change broad, or gave no readable decision, this one is broad too. A change
 *   to the routing is a shared path there, so it cannot narrow itself.
 * - A job that is routed off still reports under its required name (its steps are skipped, the
 *   job is not), so a required check is never left pending. `tooling/ci/gate.ts` then checks
 *   that each job did exactly what this decision said.
 *
 * The category table, the dependency graph and the isolation proofs behind each narrowing are
 * documented in docs/contributing/ci.md and enforced by tests/ci.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { WEBSITE_SOURCES } from "../../apps/website/lib/sources";
import { PACKAGE_IDS, PACKAGES, type PackageId } from "../release/packages";

export const SCHEMA = "comforge-ci-impact/v1";

export type Category =
  | "website"
  | "knowledge-host"
  | "desktop"
  | "package"
  | "package-tests"
  | "docs"
  | "examples"
  | "knowledge"
  | "benchmarks"
  | "release-intent"
  | "release"
  | "shared"
  | "unknown";

/**
 * The website files the desktop application imports by path (its stylesheet owns the design
 * tokens; the logo and the agent's face are one implementation for both surfaces, #203, and so is
 * the drawing of a handoff, #227; the design checker's rules judge the window's sources too, in
 * its tests). A change to one runs job `desktop`.
 */
export const DESKTOP_WEBSITE_INPUTS: readonly string[] = [
  "apps/website/app/assets/css/main.css",
  "apps/website/app/components/SiteLogo.vue",
  "apps/website/app/components/AgentAvatar.vue",
  "apps/website/app/utils/agentIdentity.ts",
  "apps/website/app/components/HandoffLine.vue",
  "apps/website/app/utils/verbs.ts",
  "apps/website/app/assets/css/handoff.css",
  "apps/website/app/assets/css/actors.css",
  "apps/website/scripts/check-design.ts",
  "apps/website/app/utils/buttonTheme.ts",
];

/**
 * The desktop application's window: the Vue interface, its browser tests and the files that build
 * it. Nothing native reads them (tests/ci/impact.test.ts, "the desktop window is isolated"), so a
 * change to these alone runs the window's checks and not the native ones.
 */
const DESKTOP_WINDOW_DIRS = ["apps/desktop/ui/", "apps/desktop/e2e/"];
const DESKTOP_WINDOW_FILES = new Set([
  "apps/desktop/index.html",
  "apps/desktop/preview.html",
  "apps/desktop/vite.config.ts",
  "apps/desktop/vite.preview.config.ts",
  "apps/desktop/playwright.config.ts",
]);
export const isDesktopWindowPath = (file: string) =>
  DESKTOP_WINDOW_FILES.has(file) ||
  DESKTOP_WINDOW_DIRS.some((d) => file.startsWith(d)) ||
  DESKTOP_WEBSITE_INPUTS.includes(file);

/**
 * What job `desktop` does. `full`: every check on every target (types, engine, window, browsers,
 * native lints and tests, installers, packaged smoke test). `window`: the window's checks on one
 * runner (types, component tests, both browser engines, the production bundle).
 */
export type DesktopMode = "full" | "window" | "none";
export const DESKTOP_TARGETS = [
  { os: "macos-latest", target: "aarch64-apple-darwin" },
  { os: "ubuntu-latest", target: "x86_64-unknown-linux-gnu" },
] as const;
/** The cells of job `desktop` for a mode: constants only, never anything from the diff. */
export const desktopMatrix = (mode: DesktopMode) =>
  mode === "window"
    ? DESKTOP_TARGETS.filter((t) => t.os === "ubuntu-latest")
    : [...DESKTOP_TARGETS];

/** Categories that always run everything. */
const BROAD: readonly Category[] = ["release", "shared", "unknown"];

export type TestMode = "full" | "selected" | "none";

export interface JobDecision {
  readonly run: boolean;
  readonly reason: string;
}

export interface Decision {
  readonly schema: typeof SCHEMA;
  readonly event: string;
  readonly base: string | null;
  readonly head: string | null;
  /** Why the whole decision is broad, when it is (an event, a diff that could not be read). */
  readonly broad: string | null;
  readonly changed: number;
  readonly categories: Readonly<Partial<Record<Category, number>>>;
  /** A few paths per category, for the summary; the full list is in the diff itself. */
  readonly examples: Readonly<Partial<Record<Category, readonly string[]>>>;
  readonly packages: {
    readonly changed: readonly PackageId[];
    /** Changed packages plus every package that depends on one, transitively. */
    readonly affected: readonly PackageId[];
  };
  readonly tests: {
    readonly mode: TestMode;
    /** Package test suites to run in `selected` mode. */
    readonly packages: readonly PackageId[];
    /** Whether the repository suites (`tests/`) run in `selected` mode. */
    readonly repository: boolean;
    readonly reason: string;
  };
  readonly jobs: {
    /** The package security and public-API suites inside job `checks`. */
    readonly packageSuites: JobDecision;
    readonly workerUser: JobDecision;
    readonly rehearsal: JobDecision;
    readonly website: JobDecision;
    /**
     * The private knowledge MCP host (apps/knowledge-mcp, job `knowledge-host`): its own lockfile
     * pins published packages, so only its own files, its corpus (`docs/`) or a broad change can
     * change its result.
     */
    readonly knowledgeHost: JobDecision;
    /**
     * Comforge Studio (apps/desktop, job `desktop`): its own lockfile pins published
     * packages, so only its own files, the website files it imports (`DESKTOP_WEBSITE_INPUTS`) or
     * a broad change can change its result. `mode` says how much of it: a change to the window
     * alone (`isDesktopWindowPath`) runs the window's checks; anything else, and every push to
     * main, runs all of it.
     */
    readonly desktop: JobDecision & { readonly mode: DesktopMode };
    /** The TypeScript examples, installed from npm and run (job `examples`). */
    readonly examples: JobDecision;
    /**
     * The MCP Apps Views in Chromium (job `mcp-view`, tooling/apps/checkViews.ts: the review
     * dashboard and the knowledge explorer): whenever @comforge/mcp, which serves them, is
     * affected, or the change is broad.
     */
    readonly mcpView: JobDecision;
  };
  /** Eligibility only. Nothing in this repository deploys; Cloudflare's Git integration does. */
  readonly deployment: { readonly eligible: boolean; readonly reason: string };
  /**
   * The same for the knowledge host's Worker. Every push to main is eligible: the deployment
   * workflow (.github/workflows/knowledge-deploy.yml) activates each validated main commit, so the
   * served revision can equal main. The reason says whether the snapshot's content can change.
   */
  readonly knowledgeHostDeployment: { readonly eligible: boolean; readonly reason: string };
}

export type Graph = Readonly<Record<PackageId, readonly PackageId[]>>;

const isPackageId = (id: string): id is PackageId =>
  (PACKAGE_IDS as readonly string[]).includes(id);

/** Paths the classifier accepts as ordinary. Anything else is `unknown`, which is broad. */
const ORDINARY_PATH = /^[A-Za-z0-9_@+.][A-Za-z0-9_@+.\-/ ()[\]]*$/;

const globToRegExp = (glob: string) =>
  new RegExp(
    `^${glob
      .split("**")
      .map((part) =>
        part
          .split("*")
          .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
          .join("[^/]*"),
      )
      .join(".*")}$`,
  );
const WEBSITE_PATTERNS = WEBSITE_SOURCES.map(globToRegExp);
export const isWebsiteSource = (file: string) => WEBSITE_PATTERNS.some((re) => re.test(file));

/** Files at the repository root, or exact paths, that configure every job. */
const SHARED_FILES = new Set([
  "package.json",
  "bun.lock",
  "tsconfig.json",
  "biome.json",
  "commitlint.config.ts",
  "opencode.json",
  ".node-version",
  ".gitignore",
  ".gitattributes",
  ".mcp.json",
  // The website's source list is CI policy: the classifier itself reads it.
  "apps/website/lib/sources.ts",
]);
/** Directories whose content governs or is exercised by every job. */
const SHARED_DIRS = [
  ".github/",
  ".husky/",
  "harness/",
  "tooling/",
  "examples/",
  ".codex/",
  ".opencode/",
  ".agents/",
];
const KNOWLEDGE_DIRS = ["knowledge/", "context/", "skills/", ".claude/skills/"];
const KNOWLEDGE_FILES = new Set(["AGENTS.md", "CLAUDE.md"]);
const DOCS_FILES = new Set(["README.md", "llms.txt", "LICENSE"]);

/** One changed path → its category and, for a package path, the package. First match wins. */
export function categorize(file: string): { category: Category; package?: PackageId } {
  if (!ORDINARY_PATH.test(file) || file.split("/").some((s) => s === "" || s === "." || s === ".."))
    return { category: "unknown" };
  // The TypeScript examples pin PUBLISHED packages, so no workspace change can affect them and
  // they affect nothing but their own job and the validators (snippets, examples) in `checks`.
  if (file.startsWith("examples/typescript/")) return { category: "examples" };
  if (SHARED_FILES.has(file) || SHARED_DIRS.some((d) => file.startsWith(d)))
    return { category: "shared" };
  // Every root `comforge.*.json` is policy or configuration the harness and validators read.
  if (/^comforge\.[a-z.-]+\.json$/.test(file)) return { category: "shared" };
  // Agent permissions and hooks are policy; the skills beside them are knowledge.
  if (file.startsWith(".claude/") && !file.startsWith(".claude/skills/"))
    return { category: "shared" };
  // An intent describes a change for the release planner (job `checks` plans it on every run,
  // and the rehearsal runs for it); released records and baselines are the release boundary.
  if (file.startsWith("release-intents/")) return { category: "release-intent" };
  if (file.startsWith("releases/")) return { category: "release" };
  const [top, second] = file.split("/");
  if (top === "packages") {
    if (second && isPackageId(second) && file.startsWith(`packages/${second}/`))
      return { category: "package", package: second };
    return { category: "unknown" };
  }
  if (top === "tests") {
    // tests/<package id>/ is that package's consumer suite; every other suite is cross-cutting.
    if (second && isPackageId(second) && file.startsWith(`tests/${second}/`))
      return { category: "package-tests", package: second };
    return { category: "shared" };
  }
  if (file.startsWith("apps/website/") || file === "wrangler.jsonc") return { category: "website" };
  if (file.startsWith("apps/knowledge-mcp/")) return { category: "knowledge-host" };
  if (file.startsWith("apps/desktop/")) return { category: "desktop" };
  if (file.startsWith("apps/")) return { category: "unknown" };
  if (file.startsWith("docs/") || DOCS_FILES.has(file)) return { category: "docs" };
  if (KNOWLEDGE_FILES.has(file) || KNOWLEDGE_DIRS.some((d) => file.startsWith(d)))
    return { category: "knowledge" };
  if (file.startsWith("benchmarks/") || file.startsWith("evidence/"))
    return { category: "benchmarks" };
  return { category: "unknown" };
}

/** Changed packages plus every package that depends on one of them, transitively. */
export function affectedPackages(changed: readonly PackageId[], graph: Graph): PackageId[] {
  const out = new Set<PackageId>(changed);
  for (let grew = true; grew; ) {
    grew = false;
    for (const id of PACKAGE_IDS)
      if (!out.has(id) && (graph[id] ?? []).some((dep) => out.has(dep))) {
        out.add(id);
        grew = true;
      }
  }
  return PACKAGE_IDS.filter((id) => out.has(id));
}

/**
 * The package dependency graph: the registry's `dependsOn` joined with every `@comforge/*` entry
 * of each manifest (dependencies, peer, optional and dev), so an optional integration counts.
 */
export function loadGraph(repo: string): Graph {
  const graph = {} as Record<PackageId, PackageId[]>;
  for (const id of PACKAGE_IDS) {
    const deps = new Set<string>(PACKAGES[`@comforge/${id}`].dependsOn);
    const manifest = JSON.parse(
      readFileSync(path.join(repo, "packages", id, "package.json"), "utf8"),
    ) as Record<string, Record<string, string> | undefined>;
    for (const field of [
      "dependencies",
      "peerDependencies",
      "optionalDependencies",
      "devDependencies",
    ])
      for (const name of Object.keys(manifest[field] ?? {}))
        if (name.startsWith("@comforge/")) deps.add(name);
    graph[id] = [...deps]
      .map((name) => name.slice("@comforge/".length))
      .filter((dep): dep is PackageId => isPackageId(dep) && dep !== id);
  }
  return graph;
}

export interface Input {
  readonly event: string;
  /** `refs/heads/main` for a push to main; used only for deployment eligibility. */
  readonly ref?: string;
  readonly base: string | null;
  readonly head: string | null;
  /** Changed paths (both sides of a rename), or the reason they could not be read. */
  readonly files: readonly string[] | { readonly unavailable: string };
  readonly graph: Graph;
  /**
   * What the base branch's classifier said of the same range (`readTrustedBase`), for a pull
   * request in CI. Absent where no trusted decision is asked for (a local run, a push).
   */
  readonly trustedBase?: TrustedBase;
}

export type TrustedBase = { readonly broad: string | null } | { readonly unavailable: string };

/**
 * The base branch's decision for a range, read from the file its classifier wrote. Only `broad`
 * is taken from it, so the two classifiers may differ in every other field. A file that is
 * missing, unreadable, of another schema family or about another range is `unavailable`.
 */
export function readTrustedBase(
  file: string,
  range: { base: string | null; head: string | null },
): TrustedBase {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { unavailable: "the base branch's classifier wrote no readable decision" };
  }
  const d = value as { schema?: unknown; base?: unknown; head?: unknown; broad?: unknown };
  if (d === null || typeof d !== "object" || typeof d.schema !== "string")
    return { unavailable: "the base branch's decision is not a decision" };
  if (!d.schema.startsWith("comforge-ci-impact/"))
    return { unavailable: "the base branch's decision has another schema" };
  if (d.base !== range.base || d.head !== range.head)
    return { unavailable: "the base branch's decision is about another range" };
  if (d.broad !== null && typeof d.broad !== "string")
    return { unavailable: "the base branch's decision does not say whether it is broad" };
  return { broad: d.broad };
}

const NARROWABLE_EVENTS = new Set(["pull_request", "push"]);

export function decide(input: Input): Decision {
  const files = Array.isArray(input.files)
    ? [...new Set(input.files as readonly string[])].sort()
    : [];
  let broad: string | null = null;
  if (!NARROWABLE_EVENTS.has(input.event))
    broad = `event ${input.event || "(none)"} always runs everything`;
  else if (!Array.isArray(input.files))
    broad = (input.files as { unavailable: string }).unavailable;
  else if (files.length === 0) broad = "the diff is empty, which a real change never is";

  const categories: Partial<Record<Category, number>> = {};
  const examples: Partial<Record<Category, string[]>> = {};
  const changedPackages = new Set<PackageId>();
  for (const file of files) {
    const c = categorize(file);
    categories[c.category] = (categories[c.category] ?? 0) + 1;
    const list = examples[c.category] ?? [];
    examples[c.category] = list;
    if (list.length < 5) list.push(file);
    if (c.package) changedPackages.add(c.package);
  }
  const has = (c: Category) => (categories[c] ?? 0) > 0;
  const broadCategory = BROAD.find(has);
  if (!broad && broadCategory)
    broad = `${categories[broadCategory]} ${broadCategory} path(s), e.g. ${examples[broadCategory]?.[0]}`;

  // A pull request is held to its base branch's classifier: never narrower than that one.
  if (!broad && input.event === "pull_request" && input.trustedBase) {
    if ("unavailable" in input.trustedBase) broad = input.trustedBase.unavailable;
    else if (input.trustedBase.broad !== null)
      broad = `the base branch's classifier calls this change broad: ${input.trustedBase.broad}`;
  }

  const changed = PACKAGE_IDS.filter((id) => changedPackages.has(id));
  const affected = affectedPackages(changed, input.graph);
  const everyPackage = affected.length === PACKAGE_IDS.length;

  const onMain = input.event === "push" && input.ref === "refs/heads/main";

  let tests: Decision["tests"];
  if (broad) tests = { mode: "full", packages: [...PACKAGE_IDS], repository: true, reason: broad };
  // Main is the release boundary: the release workflow builds from CI's result for exactly this
  // commit, so every suite runs on every platform there, whatever the pull request narrowed to.
  else if (onMain)
    tests = {
      mode: "full",
      packages: [...PACKAGE_IDS],
      repository: true,
      reason: "a push to main is the release boundary: every suite runs",
    };
  else if (everyPackage)
    tests = {
      mode: "full",
      packages: [...PACKAGE_IDS],
      repository: true,
      reason: `${changed.join(", ")} changed and every package depends on it`,
    };
  else if (affected.length > 0)
    tests = {
      mode: "selected",
      packages: affected,
      repository: true,
      reason: `${changed.join(", ")} changed; dependents ${affected.filter((id) => !changedPackages.has(id)).join(", ") || "none"}; unaffected package suites skipped`,
    };
  else if (
    has("docs") ||
    has("examples") ||
    has("knowledge") ||
    has("benchmarks") ||
    has("release-intent")
  )
    tests = {
      mode: "selected",
      packages: [],
      repository: true,
      reason:
        "documentation, TypeScript examples, knowledge, benchmark evidence or release intents only: the repository suites read them, no package suite does",
    };
  else
    tests = {
      mode: "none",
      packages: [],
      repository: false,
      reason:
        "website, knowledge host or desktop application only: no package or repository suite reads apps/website, apps/knowledge-mcp or apps/desktop",
    };

  const packagesTouched = tests.mode === "full" || affected.length > 0 || has("release-intent");
  const workerUser: JobDecision =
    tests.mode === "full" || affected.includes("cli")
      ? { run: true, reason: tests.mode === "full" ? tests.reason : "@comforge/cli is affected" }
      : { run: false, reason: "@comforge/cli, which owns the host policy, is not affected" };
  const rehearsal: JobDecision = packagesTouched
    ? {
        run: true,
        reason:
          tests.mode === "full"
            ? tests.reason
            : affected.length > 0
              ? `packages affected: ${affected.join(", ")}`
              : "a release intent changed",
      }
    : { run: false, reason: "no package, release metadata or release tooling changed" };
  // The fast security and public-API suites in job `checks` belong to @comforge/core, cli and mcp
  // (packages/core, packages/cli, packages/mcp tests and tests/cli). Every other package feeds cli,
  // so any package change runs them; documentation, knowledge and website changes cannot reach them.
  const suiteOwners = affected.filter((id) => id === "core" || id === "cli" || id === "mcp");
  const packageSuites: JobDecision =
    tests.mode === "full"
      ? { run: true, reason: tests.reason }
      : suiteOwners.length > 0
        ? {
            run: true,
            reason: `affected: ${suiteOwners.map((id) => `@comforge/${id}`).join(", ")}`,
          }
        : {
            run: false,
            reason: "@comforge/core, cli and mcp, which own these suites, are not affected",
          };
  const websiteInputs = files.filter(isWebsiteSource);
  const website: JobDecision = broad
    ? { run: true, reason: broad }
    : websiteInputs.length > 0
      ? { run: true, reason: `${websiteInputs.length} website source(s), e.g. ${websiteInputs[0]}` }
      : {
          run: false,
          reason: "no path the website is generated from changed (apps/website/lib/sources.ts)",
        };

  // The knowledge host installs the exact published packages it pins; it reads the repository only
  // as its corpus: the committed docs/ (the bundle policy's prefixes) and comforge.knowledge.json
  // (a root comforge.*.json, which is shared and so broad).
  const corpusInputs = files.filter((f) => f.startsWith("docs/"));
  const knowledgeHost: JobDecision = broad
    ? { run: true, reason: broad }
    : has("knowledge-host")
      ? {
          run: true,
          reason: `${categories["knowledge-host"]} knowledge host path(s), e.g. ${examples["knowledge-host"]?.[0]}`,
        }
      : corpusInputs.length > 0
        ? {
            run: true,
            reason: `${corpusInputs.length} path(s) of the remote knowledge corpus, e.g. ${corpusInputs[0]}`,
          }
        : {
            run: false,
            reason: "no knowledge host file and no corpus document (docs/) changed",
          };

  // The desktop application installs the exact published packages it pins and bundles them; of
  // the rest of the repository it reads only the website's stylesheet and logo.
  const desktopShared = files.filter((f) => DESKTOP_WEBSITE_INPUTS.includes(f));
  const desktopInputs = files.filter(
    (f) => categorize(f).category === "desktop" || DESKTOP_WEBSITE_INPUTS.includes(f),
  );
  const desktopNative = desktopInputs.filter((f) => !isDesktopWindowPath(f));
  const desktop: Decision["jobs"]["desktop"] = broad
    ? { run: true, mode: "full", reason: broad }
    : desktopInputs.length === 0
      ? {
          run: false,
          mode: "none",
          reason: "no desktop application file and none of the website files it imports changed",
        }
      : onMain
        ? {
            run: true,
            mode: "full",
            reason: `main changed ${desktopInputs.length} desktop input(s), e.g. ${desktopInputs[0]}: every desktop check runs on the release boundary`,
          }
        : desktopNative.length > 0
          ? {
              run: true,
              mode: "full",
              reason: `${desktopNative.length} desktop path(s) outside the window, e.g. ${desktopNative[0]}`,
            }
          : {
              run: true,
              mode: "window",
              reason: has("desktop")
                ? `${desktopInputs.length} path(s) of the desktop window only, e.g. ${desktopInputs[0]}: no native check reads them`
                : `${desktopShared.length} website file(s) the desktop window imports, e.g. ${desktopShared[0]}`,
            };

  // The examples install the exact published versions they pin, never the workspace: only a
  // change to an example (or a broad change: tooling, releases, a schedule) can change their run.
  const examplesJob: JobDecision = broad
    ? { run: true, reason: broad }
    : has("examples")
      ? {
          run: true,
          reason: `${categories.examples} example path(s), e.g. ${examples.examples?.[0]}`,
        }
      : {
          run: false,
          reason: "no TypeScript example changed; they pin published packages, not the workspace",
        };

  const mcpView: JobDecision = broad
    ? { run: true, reason: broad }
    : affected.includes("mcp")
      ? { run: true, reason: "@comforge/mcp, which serves the review dashboard View, is affected" }
      : { run: false, reason: "@comforge/mcp is not affected" };

  const deployment =
    onMain && website.run && !broad
      ? { eligible: true, reason: `main changed ${websiteInputs.length} website source(s)` }
      : onMain && website.run
        ? {
            eligible: true,
            reason: `main changed and the diff is broad (${broad}); a rebuild is the safe assumption`,
          }
        : {
            eligible: false,
            reason: onMain
              ? "main changed no website source"
              : "only a push to main can be a production deployment",
          };

  const knowledgeHostDeployment = !onMain
    ? { eligible: false, reason: "only a push to main can be a production deployment" }
    : knowledgeHost.run
      ? { eligible: true, reason: `main changed: ${knowledgeHost.reason}` }
      : {
          eligible: true,
          reason:
            "main changed no knowledge host file and no corpus document: a new revision, same content",
        };

  return {
    schema: SCHEMA,
    event: input.event,
    base: input.base,
    head: input.head,
    broad,
    changed: files.length,
    categories,
    examples,
    packages: { changed, affected },
    tests,
    jobs: {
      packageSuites,
      workerUser,
      rehearsal,
      website,
      knowledgeHost,
      desktop,
      examples: examplesJob,
      mcpView,
    },
    deployment,
    knowledgeHostDeployment,
  };
}

// ── Reading the change from git ────────────────────────────────────────────────────────────────

const SHA = /^[0-9a-f]{40}$/;
const ZERO = "0".repeat(40);

const git = (repo: string, args: string[]) => {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout ?? "" };
};
const exists = (repo: string, sha: string) => git(repo, ["cat-file", "-e", `${sha}^{commit}`]).ok;

/** Both sides of every changed entry between two commits, renames and deletions included. */
export function changedFiles(
  repo: string,
  base: string,
  head: string,
): string[] | { unavailable: string } {
  const r = git(repo, ["diff", "--name-status", "-z", "-M", "--no-ext-diff", base, head, "--"]);
  if (!r.ok) return { unavailable: `git diff ${base.slice(0, 12)} ${head.slice(0, 12)} failed` };
  const fields = r.out.split("\0");
  const files: string[] = [];
  for (let i = 0; i < fields.length; ) {
    const status = fields[i] as string;
    if (status === "") {
      i += 1;
      continue;
    }
    const paths = /^[RC]/.test(status) ? 2 : 1;
    for (let n = 1; n <= paths; n += 1) {
      const file = fields[i + n];
      if (file === undefined) return { unavailable: "git diff output ended inside an entry" };
      files.push(file);
    }
    i += 1 + paths;
  }
  return files;
}

export interface EventContext {
  readonly event: string;
  readonly ref?: string;
  /** pull_request: the base branch's commit; push: the commit before the push. */
  readonly before?: string;
  /** pull_request: the pull request's head commit; push: the pushed commit. */
  readonly after?: string;
}

/** The base and head to compare for an event, or why they cannot be established. */
export function resolveRange(
  repo: string,
  ctx: EventContext,
):
  | { base: string; head: string }
  | { unavailable: string; base: string | null; head: string | null } {
  const before = ctx.before ?? "";
  const after = ctx.after ?? "";
  const fail = (unavailable: string) => ({
    unavailable,
    base: SHA.test(before) ? before : null,
    head: SHA.test(after) ? after : null,
  });
  if (!NARROWABLE_EVENTS.has(ctx.event))
    return fail(`event ${ctx.event || "(none)"} always runs everything`);
  if (!SHA.test(after)) return fail("the head commit is not a full SHA");
  if (!exists(repo, after)) return fail(`head ${after.slice(0, 12)} is not in this checkout`);
  if (!SHA.test(before)) return fail("the base commit is not a full SHA");
  if (before === ZERO) return fail("a new branch has no previous commit to compare with");
  if (!exists(repo, before))
    return fail(
      `base ${before.slice(0, 12)} is not in this checkout (force push or shallow fetch)`,
    );
  if (ctx.event === "push") {
    // A force push replaces history: `before` is then not an ancestor and the range is not the push.
    if (!git(repo, ["merge-base", "--is-ancestor", before, after]).ok)
      return fail(`base ${before.slice(0, 12)} is not an ancestor of head (force push)`);
    return { base: before, head: after };
  }
  const mergeBase = git(repo, ["merge-base", before, after]).out.trim();
  if (!SHA.test(mergeBase)) return fail("the pull request has no merge base with its base branch");
  return { base: mergeBase, head: after };
}

export function classify(repo: string, ctx: EventContext, trustedBaseFile?: string): Decision {
  const range = resolveRange(repo, ctx);
  const graph = loadGraph(repo);
  const trustedBase =
    trustedBaseFile && ctx.event === "pull_request"
      ? readTrustedBase(trustedBaseFile, range)
      : undefined;
  if ("unavailable" in range)
    return decide({
      event: ctx.event,
      ref: ctx.ref,
      base: range.base,
      head: range.head,
      files: range,
      graph,
    });
  return decide({
    event: ctx.event,
    ref: ctx.ref,
    base: range.base,
    head: range.head,
    files: changedFiles(repo, range.base, range.head),
    graph,
    trustedBase,
  });
}

// ── Output ─────────────────────────────────────────────────────────────────────────────────────

/** The plan `tooling/ci/runTests.ts` executes: registry ids only, never a path from the diff. */
export const testPlan = (d: Decision) => ({
  mode: d.tests.mode,
  packages: d.tests.packages,
  repository: d.tests.repository,
});

export function outputs(d: Decision): Record<string, string> {
  return {
    tests: d.tests.mode,
    "test-plan": JSON.stringify(testPlan(d)),
    "package-suites": String(d.jobs.packageSuites.run),
    "worker-user": String(d.jobs.workerUser.run),
    rehearsal: String(d.jobs.rehearsal.run),
    website: String(d.jobs.website.run),
    "knowledge-host": String(d.jobs.knowledgeHost.run),
    desktop: String(d.jobs.desktop.run),
    "desktop-mode": d.jobs.desktop.mode,
    "desktop-matrix": JSON.stringify(desktopMatrix(d.jobs.desktop.mode)),
    examples: String(d.jobs.examples.run),
    "mcp-view": String(d.jobs.mcpView.run),
    decision: JSON.stringify(d),
  };
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
export function summary(d: Decision): string {
  const row = (job: string, run: string, reason: string) => `| ${job} | ${run} | ${cell(reason)} |`;
  const lines = [
    "## CI impact routing",
    "",
    `Event \`${cell(d.event)}\` · base \`${d.base?.slice(0, 12) ?? "none"}\` · head \`${d.head?.slice(0, 12) ?? "none"}\` · ${d.changed} changed path(s)`,
    "",
    d.broad
      ? `**Broad:** ${cell(d.broad)}`
      : "**Narrowed:** every changed path has a known category, here and on the base branch.",
    "",
    "| Job | Runs | Why |",
    "|---|---|---|",
    row(
      "Lint, types, validators, workflow and repository policy",
      "always",
      "governance runs on every change",
    ),
    row(
      "Package security and public-API suites (in the same job)",
      d.jobs.packageSuites.run ? "yes" : "skipped",
      d.jobs.packageSuites.reason,
    ),
    row(
      "Tests (Linux and macOS, Node 22/24/26)",
      d.tests.mode === "selected"
        ? `selected: ${[...d.tests.packages.map((id) => `packages/${id}`), ...(d.tests.repository ? ["tests/"] : [])].join(", ")}`
        : d.tests.mode,
      d.tests.reason,
    ),
    row(
      "Host policy with a second OS user",
      d.jobs.workerUser.run ? "yes" : "skipped",
      d.jobs.workerUser.reason,
    ),
    row("Release rehearsal", d.jobs.rehearsal.run ? "yes" : "skipped", d.jobs.rehearsal.reason),
    row(
      "Website build, test, accessibility",
      d.jobs.website.run ? "yes" : "skipped",
      d.jobs.website.reason,
    ),
    row(
      "Knowledge MCP host (snapshot, Worker build, workerd tests)",
      d.jobs.knowledgeHost.run ? "yes" : "skipped",
      d.jobs.knowledgeHost.reason,
    ),
    row(
      "Desktop application (tests, browser tests, native tests, packaged smoke)",
      d.jobs.desktop.mode === "full"
        ? "yes"
        : d.jobs.desktop.mode === "window"
          ? "window only: types, component tests, browsers, bundle (Linux)"
          : "skipped",
      d.jobs.desktop.reason,
    ),
    row(
      "TypeScript examples (npm install, typecheck, run on Node and Bun)",
      d.jobs.examples.run ? "yes" : "skipped",
      d.jobs.examples.reason,
    ),
    row(
      "MCP Apps Views (Chromium, official AppBridge, axe)",
      d.jobs.mcpView.run ? "yes" : "skipped",
      d.jobs.mcpView.reason,
    ),
    row(
      "Site deployment (eligibility only)",
      d.deployment.eligible ? "eligible" : "not eligible",
      d.deployment.reason,
    ),
    row(
      "Knowledge host deployment (eligibility only)",
      d.knowledgeHostDeployment.eligible ? "eligible" : "not eligible",
      d.knowledgeHostDeployment.reason,
    ),
    "",
    "| Category | Paths | Examples |",
    "|---|---|---|",
    ...Object.entries(d.categories).map(
      ([c, n]) =>
        `| ${c} | ${n} | ${(d.examples[c as Category] ?? []).map((f) => `\`${cell(f).replace(/`/g, "'")}\``).join(", ")} |`,
    ),
  ];
  return `${lines.join("\n")}\n`;
}

if (import.meta.main) {
  const repo = path.resolve(import.meta.dir, "../..");
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const env = process.env;
  const event = arg("--event") ?? env.CI_EVENT ?? "";
  const ctx: EventContext = {
    event,
    ref: arg("--ref") ?? env.CI_REF,
    before: arg("--base") ?? (event === "pull_request" ? env.CI_PR_BASE : env.CI_PUSH_BEFORE),
    after: arg("--head") ?? (event === "pull_request" ? env.CI_PR_HEAD : env.CI_PUSH_AFTER),
  };
  let decision: Decision;
  let failed = false;
  try {
    decision = classify(repo, ctx, arg("--trusted-base") ?? (env.CI_BASE_DECISION || undefined));
  } catch (error) {
    // A classifier that cannot classify broadens every job, and still fails its own job so the
    // gate reports it.
    failed = true;
    decision = decide({
      event: ctx.event,
      ref: ctx.ref,
      base: null,
      head: null,
      files: {
        unavailable: `the classifier failed: ${error instanceof Error ? error.message : String(error)}`,
      },
      graph: Object.fromEntries(PACKAGE_IDS.map((id) => [id, []])) as unknown as Graph,
    });
  }
  const out = arg("--out");
  if (out) writeFileSync(out, `${JSON.stringify(decision, null, 2)}\n`);
  if (env.GITHUB_OUTPUT && existsSync(env.GITHUB_OUTPUT))
    appendFileSync(
      env.GITHUB_OUTPUT,
      Object.entries(outputs(decision))
        .map(([k, v]) => `${k}=${v}\n`)
        .join(""),
    );
  if (env.GITHUB_STEP_SUMMARY && existsSync(env.GITHUB_STEP_SUMMARY))
    appendFileSync(env.GITHUB_STEP_SUMMARY, summary(decision));
  console.log(
    process.argv.includes("--json") ? JSON.stringify(decision, null, 2) : summary(decision),
  );
  if (failed) process.exit(1);
}
