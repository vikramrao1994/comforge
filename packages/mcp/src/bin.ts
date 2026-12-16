#!/usr/bin/env node
/**
 * `comforge-mcp`: a local stdio server over one or more repositories.
 *
 *   comforge-mcp [--repository DIR]... [--profile read-only|reviewer|executor|publisher]... [--compact-discovery] [--summary-text] [--no-knowledge] [--toolset NAME] [--offline] [--tasks DIR] [--apps]
 *
 * `--toolset` lists one task kind's tools only; it narrows the profiles' tools, never widens.
 * `--tasks DIR` (0.16.0) offers the MCP Tasks extension to 2026-07-28 clients for comforge_verify and
 * comforge_tdd red/green: tasks are kept in DIR and run on a worker thread of this process.
 * `--apps` (0.16.0) puts the read-only MCP Apps review dashboard on comforge_pr.
 * Defaults: the current directory's repository and the read-only profile. The operator
 * chooses both at launch; a caller can never widen them. Credentials come from each
 * repository's trusted `security.credentials` source (an environment variable or `gh`),
 * read by this process and never returned.
 *
 * Knowledge: when the optional `@comforge/knowledge` package is installed, each repository's
 * committed Markdown is searchable (`comforge_knowledge_*`), lexically, from an index kept in
 * that repository's checkout. `--no-knowledge` leaves the tools out.
 *
 * Dispatch (0.18.0): `--dispatch-store DIR --dispatch-receiver FILE` serves the read-only
 * dispatch tools from a dispatch receiver's store (needs the optional `@comforge/dispatch`).
 */
import path from "node:path";
import { defaultRuntime, parseConfig } from "@comforge/cli";
import { PROFILES, type Profile, TOOLSET_NAMES, type Toolset } from "./contracts.ts";
import { createStoreDispatch } from "./dispatchStore.ts";
import type { RepositoryBinding } from "./host.ts";
import { createCheckoutKnowledge } from "./knowledge.ts";
import { serveStdio } from "./stdio.ts";
import { createFileTaskStore, createThreadTaskWorker } from "./tasks.ts";

function usage(message: string): never {
  process.stderr.write(
    `comforge-mcp: ${message}\nusage: comforge-mcp [--repository DIR]... [--profile ${PROFILES.join("|")}]... [--compact-discovery] [--summary-text] [--no-knowledge] [--toolset ${TOOLSET_NAMES.join("|")}] [--offline] [--tasks DIR] [--apps] [--dispatch-store DIR --dispatch-receiver FILE]\n`,
  );
  process.exit(2);
}

const argv = process.argv.slice(2);
if (argv.includes("--help")) usage("help");
const compactDiscovery = argv.includes("--compact-discovery");
const summaryText = argv.includes("--summary-text");
const noKnowledge = argv.includes("--no-knowledge");
const offline = argv.includes("--offline");
const apps = argv.includes("--apps");
const args = argv.filter(
  (a) =>
    a !== "--compact-discovery" &&
    a !== "--summary-text" &&
    a !== "--no-knowledge" &&
    a !== "--offline" &&
    a !== "--apps",
);
const dirs: string[] = [];
const profiles: Profile[] = [];
let toolset: Toolset | undefined;
let tasksDir: string | undefined;
let dispatchStore: string | undefined;
let dispatchReceiver: string | undefined;
for (let i = 0; i < args.length; i += 2) {
  const [flag, value] = [args[i], args[i + 1]];
  if (!value) usage(`${flag} needs a value`);
  if (flag === "--repository") dirs.push(path.resolve(value));
  else if (flag === "--profile") {
    if (!(PROFILES as readonly string[]).includes(value)) usage(`unknown profile ${value}`);
    profiles.push(value as Profile);
  } else if (flag === "--toolset") {
    if (!(TOOLSET_NAMES as readonly string[]).includes(value)) usage(`unknown toolset ${value}`);
    toolset = value as Toolset;
  } else if (flag === "--tasks") tasksDir = path.resolve(value);
  else if (flag === "--dispatch-store") dispatchStore = path.resolve(value);
  else if (flag === "--dispatch-receiver") dispatchReceiver = path.resolve(value);
  else usage(`unknown option ${flag}`);
}

const base = defaultRuntime();
const git = (cwd: string, ...a: string[]) => {
  const r = base.run("git", a, { cwd });
  if (r.status !== 0) usage(`${cwd} is not a Git repository`);
  return r.stdout.trim();
};
const bindings: RepositoryBinding[] = (dirs.length > 0 ? dirs : [process.cwd()]).map((dir) => {
  const root = git(dir, "rev-parse", "--show-toplevel");
  const commonDir = path.resolve(root, git(root, "rev-parse", "--git-common-dir"));
  const shown = base.run("git", ["show", "refs/remotes/origin/HEAD:comforge.config.json"], {
    cwd: root,
  });
  const fallback =
    shown.status === 0
      ? shown
      : base.run("git", ["show", "refs/remotes/origin/main:comforge.config.json"], { cwd: root });
  if (fallback.status !== 0) usage(`${root} has no comforge.config.json on its base branch`);
  const config = parseConfig(fallback.stdout, "comforge.config.json");
  const id = config.repository.name
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "-")
    .slice(0, 64);
  return { id, root, commonDir, owner: config.repository.owner, name: config.repository.name };
});

const runtime = (b: RepositoryBinding) => ({ ...base, cwd: b.root });

/**
 * Whether GitHub reads can work: --offline says no; otherwise every repository's configured
 * credential must resolve. Checked once at launch, locally: an environment variable is set, or
 * `gh auth token` succeeds. Nothing is read from the network and no token is kept.
 */
function trackerReads(): { available: true } | { available: false; reason: string } {
  if (offline) return { available: false, reason: "the server was started with --offline" };
  for (const dir of bindings.map((b) => b.root)) {
    const shown = base.run("git", ["show", "refs/remotes/origin/HEAD:comforge.config.json"], {
      cwd: dir,
    });
    const text =
      shown.status === 0
        ? shown.stdout
        : base.run("git", ["show", "refs/remotes/origin/main:comforge.config.json"], { cwd: dir })
            .stdout;
    const source = parseConfig(text, "comforge.config.json").security.credentials;
    const ok =
      source.source === "env"
        ? Boolean(base.env[source.variable])
        : base.run("gh", ["auth", "token"], { cwd: dir, timeoutMs: 15_000 }).status === 0;
    if (!ok)
      return { available: false, reason: "no GitHub credential resolves for this repository" };
  }
  return { available: true };
}
const knowledge = noKnowledge
  ? null
  : await createCheckoutKnowledge({ repositories: bindings, runtime });

if ((dispatchStore === undefined) !== (dispatchReceiver === undefined))
  usage("--dispatch-store and --dispatch-receiver go together");
const dispatch =
  dispatchStore && dispatchReceiver
    ? await createStoreDispatch({ directory: dispatchStore, configFile: dispatchReceiver })
    : null;
if (dispatchStore && !dispatch) usage("--dispatch-store needs @comforge/dispatch installed");

const serving = await serveStdio({
  repositories: bindings,
  ...(knowledge ? { knowledge } : {}),
  ...(dispatch ? { dispatch } : {}),
  principal: {
    id: "local",
    profiles: profiles.length > 0 ? profiles : ["read-only"],
    repositories: "*",
  },
  host: { runtime },
  ...(compactDiscovery ? { compactDiscovery: true } : {}),
  ...(summaryText ? { textContent: "summary" as const } : {}),
  ...(toolset ? { toolset } : {}),
  trackerReads: trackerReads(),
  ...(apps ? { apps: { reviewDashboard: true } } : {}),
  ...(tasksDir
    ? { tasks: { store: createFileTaskStore(tasksDir), worker: createThreadTaskWorker() } }
    : {}),
});
// With tasks, a signal stops the running ones first, so they read `task-stopped` at once rather
// than `worker-lost` after their claim lapses. A command already running is not interrupted.
if (tasksDir)
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const)
    process.once(signal, () => {
      void serving.close().finally(() => process.exit(code));
    });
