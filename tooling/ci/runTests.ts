/**
 * `bun tooling/ci/runTests.ts` — runs the test plan the impact classifier chose
 * (`CI_TEST_PLAN`, from tooling/ci/impact.ts). `full` is exactly `bun run test`. `selected` runs
 * the same process groups as `bun run test` (package.json), restricted to the planned packages.
 *
 * The plan is checked before anything runs: an unknown mode or package id, or a missing plan,
 * runs everything instead. Commands are argument arrays; nothing from the plan reaches a shell.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { PACKAGE_IDS, type PackageId } from "../release/packages";

export interface Plan {
  readonly mode: "full" | "selected" | "none";
  readonly packages: readonly PackageId[];
  readonly repository: boolean;
}

const FULL: Plan = { mode: "full", packages: [...PACKAGE_IDS], repository: true };

/** The plan as given, or the full plan with the reason it was not accepted. */
export function parsePlan(raw: string | undefined): { plan: Plan; fallback?: string } {
  if (!raw) return { plan: FULL, fallback: "no plan was given" };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { plan: FULL, fallback: "the plan is not JSON" };
  }
  const p = value as { mode?: unknown; packages?: unknown; repository?: unknown };
  if (p === null || typeof p !== "object")
    return { plan: FULL, fallback: "the plan is not an object" };
  if (p.mode !== "full" && p.mode !== "selected" && p.mode !== "none")
    return { plan: FULL, fallback: "the plan has an unknown mode" };
  if (!Array.isArray(p.packages) || typeof p.repository !== "boolean")
    return { plan: FULL, fallback: "the plan is incomplete" };
  const ids = p.packages as unknown[];
  if (!ids.every((id) => typeof id === "string" && (PACKAGE_IDS as readonly string[]).includes(id)))
    return { plan: FULL, fallback: "the plan names a package that is not in the registry" };
  if (p.mode === "full") return { plan: FULL };
  if (p.mode === "selected" && ids.length === 0 && !p.repository)
    return { plan: FULL, fallback: "a selected plan that selects nothing" };
  return {
    plan: {
      mode: p.mode,
      packages: PACKAGE_IDS.filter((id) => ids.includes(id)),
      repository: p.repository,
    },
  };
}

const BUN_TEST = ["bun", "test", "--isolate", "--timeout", "30000"];

/**
 * The commands for a plan. The grouping mirrors `test:packages` and `test:repo`: the CLI and MCP
 * suites each get their own process, and the MCP stdio suite runs last on its own.
 */
export function commands(plan: Plan): string[][] {
  if (plan.mode === "none") return [];
  if (plan.mode === "full") return [["bun", "run", "test"]];
  const out: string[][] = [];
  const has = (id: PackageId) => plan.packages.includes(id);
  if (has("cli")) out.push([...BUN_TEST, "packages/cli"]);
  if (has("mcp")) {
    out.push([...BUN_TEST, "--path-ignore-patterns=**/stdio.test.ts", "packages/mcp"]);
    // The same suite in the 2026-07-28 protocol era (packages/mcp/test/harness.ts).
    out.push(["bun", "run", "test:mcp-modern"]);
  }
  const rest = plan.packages.filter((id) => id !== "cli" && id !== "mcp");
  if (rest.length > 0) out.push([...BUN_TEST, ...rest.map((id) => `packages/${id}`)]);
  if (has("mcp")) out.push(["bun", "run", "test:stdio"]);
  if (plan.repository) out.push(["bun", "run", "test:repo"]);
  return out;
}

if (import.meta.main) {
  const repo = path.resolve(import.meta.dir, "../..");
  const { plan, fallback } = parsePlan(process.env.CI_TEST_PLAN);
  if (fallback) console.log(`running every test: ${fallback}`);
  const list = commands(plan);
  console.log(`test plan: ${plan.mode} (${list.length} command(s))`);
  for (const command of list) {
    console.log(`\n$ ${command.join(" ")}`);
    const r = spawnSync(command[0] as string, command.slice(1), { cwd: repo, stdio: "inherit" });
    if (r.status !== 0) {
      console.error(`failed (${r.status ?? r.signal}): ${command.join(" ")}`);
      process.exit(r.status ?? 1);
    }
  }
}
