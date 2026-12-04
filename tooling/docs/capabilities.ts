/**
 * `bun run validate capabilities`: every public capability stays discoverable and consistent.
 *
 * The registry is docs/capabilities.json. A capability names its packages, CLI commands, MCP
 * tools, guide, demos, recipes and the page (or anchor) that states its limits. The check fails
 * when:
 * - a CLI command or MCP tool in the packages' contracts belongs to no capability, or to two, or a
 *   capability names one the contracts do not declare (a new command must be placed somewhere);
 * - a guide is not linked from the root README, or a guide, recipe or limits page (or anchor) is
 *   missing;
 * - a demo is not one of the demos CI re-records against the published harness;
 * - a workspace package is missing from the README's package table, docs/concepts/architecture.md
 *   or the architecture diagram, or a capability names a package that does not exist.
 *
 * An exception (`{rule, subject, reason}`) accepts one named problem with its reason; an exception
 * that matches nothing is itself a problem, so accepted gaps cannot outlive the gap.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DEMOS } from "../demos/demos";
import { cliContracts, mcpContracts } from "./contracts";
import { anchors } from "./links";

const REPO = path.resolve(import.meta.dir, "../..");
export const REGISTRY = "docs/capabilities.json";

export type Capability = {
  id: string;
  label: string;
  packages: string[];
  cli: string[];
  mcp: string[];
  guide: string;
  demos: string[];
  recipes: string[];
  limits: string;
};
export type Exception = { rule: string; subject: string; reason: string };
export type Registry = { schema: string; capabilities: Capability[]; exceptions: Exception[] };

/** Everything the rules read, so they can be tested without the repository. */
export type CapabilityInputs = {
  registry: Registry;
  readme: string;
  cliCommands: string[];
  mcpTools: string[];
  /** Workspace package names (`@comforge/<dir>`). */
  packages: string[];
  architectureDoc: string;
  architectureDiagram: string;
  /** Demos CI re-records against the published harness. */
  recordedDemos: string[];
  /** A repository-relative file's text, or null when it does not exist. */
  read: (file: string) => string | null;
};

export type Problem = { rule: string; subject: string; message: string };

const linksTo = (markdown: string, target: string) =>
  [...markdown.matchAll(/\]\(([^)\s]+)\)|(?:href|src)="([^"]+)"/g)].some(
    (m) => (m[1] ?? m[2] ?? "").split("#")[0] === target,
  );

export function capabilityProblems(input: CapabilityInputs): Problem[] {
  const found: Problem[] = [];
  const add = (rule: string, subject: string, message: string) =>
    found.push({ rule, subject, message });
  const { registry } = input;
  if (registry.schema !== "comforge-capabilities/v1")
    add("registry", REGISTRY, `schema must be comforge-capabilities/v1, not ${registry.schema}`);

  // Every command and tool belongs to exactly one capability.
  for (const [kind, declared, pick] of [
    ["cli", input.cliCommands, (c: Capability) => c.cli],
    ["mcp", input.mcpTools, (c: Capability) => c.mcp],
  ] as const) {
    const owners = new Map<string, string[]>();
    for (const c of registry.capabilities)
      for (const name of pick(c)) owners.set(name, [...(owners.get(name) ?? []), c.id]);
    for (const name of declared) {
      const o = owners.get(name) ?? [];
      if (o.length === 0)
        add(`${kind}-unowned`, name, `${kind} ${name} belongs to no capability in ${REGISTRY}`);
      if (o.length > 1) add(`${kind}-duplicate`, name, `${kind} ${name} is in ${o.join(" and ")}`);
    }
    for (const name of owners.keys())
      if (!declared.includes(name))
        add(`${kind}-unknown`, name, `${kind} ${name} is not declared by the package contracts`);
  }

  for (const c of registry.capabilities) {
    const guide = input.read(c.guide);
    if (guide === null) add("guide-missing", c.id, `${c.guide} does not exist`);
    else if (!linksTo(input.readme, c.guide))
      add("guide-unlinked", c.id, `README.md does not link ${c.guide} (${c.label})`);
    for (const r of c.recipes)
      if (input.read(r) === null) add("recipe-missing", c.id, `${r} does not exist`);
    for (const d of c.demos)
      if (!input.recordedDemos.includes(d))
        add("demo-unrecorded", c.id, `demo ${d} is not re-recorded in CI (tooling/demos/demos.ts)`);
    const [file, anchor] = c.limits.split("#") as [string, string | undefined];
    const limits = input.read(file);
    if (limits === null) add("limits-missing", c.id, `${file} does not exist`);
    else if (anchor && !anchors(limits).has(anchor))
      add("limits-missing", c.id, `${file} has no #${anchor}`);
    for (const p of c.packages)
      if (!input.packages.includes(p))
        add("package-unknown", c.id, `${p} is not a workspace package`);
  }

  // The package catalogue and both architecture views name every package.
  for (const p of input.packages) {
    const dir = p.replace("@comforge/", "");
    if (!linksTo(input.readme, `packages/${dir}/README.md`))
      add("catalogue", p, `README.md's package table does not list ${p}`);
    if (!input.architectureDoc.includes(p))
      add("catalogue", p, `docs/concepts/architecture.md does not mention ${p}`);
    if (!input.architectureDiagram.includes(p))
      add("catalogue", p, `docs/assets/diagrams/architecture.svg does not draw ${p}`);
  }

  // Accepted exceptions, and exceptions that no longer match anything.
  const used = new Set<number>();
  const kept = found.filter((f) => {
    const i = registry.exceptions.findIndex((e) => e.rule === f.rule && e.subject === f.subject);
    if (i < 0) return true;
    used.add(i);
    return false;
  });
  for (const [i, e] of registry.exceptions.entries()) {
    if (!e.reason?.trim())
      kept.push({ rule: "exception", subject: e.subject, message: "an exception needs a reason" });
    if (!used.has(i))
      kept.push({
        rule: "exception-unused",
        subject: e.subject,
        message: `exception ${e.rule} ${e.subject} matches nothing: remove it`,
      });
  }
  return kept;
}

export async function capabilityInputs(): Promise<CapabilityInputs> {
  const read = (file: string) => {
    const full = path.join(REPO, file);
    return existsSync(full) ? readFileSync(full, "utf8") : null;
  };
  const [cli, mcp] = await Promise.all([cliContracts(), mcpContracts()]);
  return {
    registry: JSON.parse(read(REGISTRY) ?? "{}") as Registry,
    readme: read("README.md") ?? "",
    cliCommands: cli.commands.map((c) => c.name),
    mcpTools: mcp.tools.map((t) => t.name),
    packages: readdirSync(path.join(REPO, "packages"))
      .filter((d) => existsSync(path.join(REPO, "packages", d, "package.json")))
      .map((d) => `@comforge/${d}`),
    architectureDoc: read("docs/concepts/architecture.md") ?? "",
    architectureDiagram: read("docs/assets/diagrams/architecture.svg") ?? "",
    recordedDemos: DEMOS.map((d) => d.name),
    read,
  };
}

export async function checkCapabilities(): Promise<string[]> {
  return capabilityProblems(await capabilityInputs()).map(
    (p) => `${p.rule} ${p.subject}: ${p.message}`,
  );
}
