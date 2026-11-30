#!/usr/bin/env node
/**
 * `comforge-mcp`: a local stdio server over one or more repositories.
 *
 *   comforge-mcp [--repository DIR]... [--profile read-only|reviewer|executor|publisher]... [--compact-discovery] [--summary-text] [--no-knowledge] [--toolset NAME]
 *
 * `--toolset` lists one task kind's tools only; it narrows the profiles' tools, never widens.
 * Defaults: the current directory's repository and the read-only profile. The operator
 * chooses both at launch; a caller can never widen them. Credentials come from each
 * repository's trusted `security.credentials` source (an environment variable or `gh`),
 * read by this process and never returned.
 *
 * Knowledge: when the optional `@comforge/knowledge` package is installed, each repository's
 * committed Markdown is searchable (`comforge_knowledge_*`), lexically, from an index kept in
 * that repository's checkout. `--no-knowledge` leaves the tools out.
 */
import path from "node:path";
import { defaultRuntime, parseConfig } from "@comforge/cli";
import { PROFILES, type Profile, TOOLSET_NAMES, type Toolset } from "./contracts.ts";
import type { RepositoryBinding } from "./host.ts";
import { createCheckoutKnowledge } from "./knowledge.ts";
import { serveStdio } from "./stdio.ts";

function usage(message: string): never {
  process.stderr.write(
    `comforge-mcp: ${message}\nusage: comforge-mcp [--repository DIR]... [--profile ${PROFILES.join("|")}]... [--compact-discovery] [--summary-text] [--no-knowledge] [--toolset ${TOOLSET_NAMES.join("|")}]\n`,
  );
  process.exit(2);
}

const argv = process.argv.slice(2);
if (argv.includes("--help")) usage("help");
const compactDiscovery = argv.includes("--compact-discovery");
const summaryText = argv.includes("--summary-text");
const noKnowledge = argv.includes("--no-knowledge");
const args = argv.filter(
  (a) => a !== "--compact-discovery" && a !== "--summary-text" && a !== "--no-knowledge",
);
const dirs: string[] = [];
const profiles: Profile[] = [];
let toolset: Toolset | undefined;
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
  } else usage(`unknown option ${flag}`);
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
const knowledge = noKnowledge
  ? null
  : await createCheckoutKnowledge({ repositories: bindings, runtime });

await serveStdio({
  repositories: bindings,
  ...(knowledge ? { knowledge } : {}),
  principal: {
    id: "local",
    profiles: profiles.length > 0 ? profiles : ["read-only"],
    repositories: "*",
  },
  host: { runtime },
  ...(compactDiscovery ? { compactDiscovery: true } : {}),
  ...(summaryText ? { textContent: "summary" as const } : {}),
  ...(toolset ? { toolset } : {}),
});
