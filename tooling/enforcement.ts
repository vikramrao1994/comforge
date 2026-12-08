/**
 * `bun tooling/validate.ts enforcement architecture`
 *
 * - enforcement: docs/contributing/enforcement.md maps every repository invariant to what
 *   enforces it. The map cannot drift from the repository: each row is `blocking` or `advisory`;
 *   a blocking row names at least one enforcement that exists (a validator of
 *   tooling/validate.ts, written `validate <name>`, or a committed file such as a test, a hook
 *   or a workflow); every path a row names exists; every validator appears in some row; and
 *   every invariant class the map promises has a section.
 * - architecture: the package boundaries of comforge.architecture.json, judged by the PUBLISHED
 *   `comforge architecture validate` of harness/ (decision 0002). Incomplete facts are a
 *   failure here, as they are in the engine.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { HARNESS_MISSING, REPO } from "./checks";

export const ENFORCEMENT_MAP = "docs/contributing/enforcement.md";
export const INVARIANT_CLASSES = [
  "Architecture and import boundaries",
  "Documentation provenance",
  "Release ownership",
  "Secrets and disclosure",
  "Frontend constitution",
  "Test selection",
  "Generated output",
  "Repository hygiene",
  "Agent workflow",
] as const;

export interface EnforcementRow {
  invariant: string;
  enforcement: string;
  kind: string;
  line: number;
}

/** The rows of every table whose header's third column is `Kind`. */
export function enforcementRows(markdown: string): EnforcementRow[] {
  const rows: EnforcementRow[] = [];
  let inKindTable = false;
  for (const [i, line] of markdown.split("\n").entries()) {
    if (!line.startsWith("|")) {
      inKindTable = false;
      continue;
    }
    const cells = line
      .slice(1, line.endsWith("|") ? -1 : undefined)
      .split(/(?<!\\)\|/)
      .map((c) => c.trim());
    if (cells[2] === "Kind") inKindTable = true;
    else if (inKindTable && cells.length >= 3 && !/^:?-+:?$/.test(cells[0] as string))
      rows.push({
        invariant: cells[0] as string,
        enforcement: cells[1] as string,
        kind: cells[2] as string,
        line: i + 1,
      });
  }
  return rows;
}

const PATH_LIKE =
  /^(?:\.[a-z]+\/|[A-Za-z0-9_.-]+\/)[^\s`]*$|^[A-Za-z0-9_.-]+\.(?:json|jsonc|ts|sh|md|yml)$/;

export function checkEnforcementMap(
  markdown: string,
  validateChecks: string[],
  exists: (repoPath: string) => boolean,
): string[] {
  const problems: string[] = [];
  const at = (row: EnforcementRow) => `${ENFORCEMENT_MAP}:${row.line}`;
  for (const section of INVARIANT_CLASSES)
    if (!markdown.includes(`\n## ${section}\n`))
      problems.push(`${ENFORCEMENT_MAP}: missing section "${section}"`);
  const rows = enforcementRows(markdown);
  if (rows.length === 0) problems.push(`${ENFORCEMENT_MAP}: no invariant rows`);
  const cited = new Set<string>();
  for (const row of rows) {
    if (row.kind !== "blocking" && row.kind !== "advisory") {
      problems.push(`${at(row)}: kind must be blocking or advisory, not "${row.kind}"`);
      continue;
    }
    let enforced = 0;
    for (const [, token] of row.enforcement.matchAll(/`([^`]+)`/g)) {
      const validator = /^validate ([a-z-]+)$/.exec(token as string);
      if (validator) {
        const name = validator[1] as string;
        cited.add(name);
        if (validateChecks.includes(name)) enforced += 1;
        else
          problems.push(
            `${at(row)}: \`validate ${name}\` is not a validator of tooling/validate.ts`,
          );
      } else if (PATH_LIKE.test(token as string)) {
        if (exists(token as string)) enforced += 1;
        else problems.push(`${at(row)}: ${token} does not exist`);
      }
    }
    if (row.kind === "blocking" && enforced === 0)
      problems.push(
        `${at(row)}: a blocking invariant names the validator, test, hook or workflow that enforces it`,
      );
  }
  for (const check of validateChecks)
    if (!cited.has(check))
      problems.push(
        `${ENFORCEMENT_MAP}: validator "${check}" enforces something the map does not list`,
      );
  return problems;
}

export function checkEnforcement(validateChecks: string[]): string[] {
  const file = path.join(REPO, ENFORCEMENT_MAP);
  if (!existsSync(file)) return [`${ENFORCEMENT_MAP} is missing`];
  return checkEnforcementMap(readFileSync(file, "utf8"), validateChecks, (p) =>
    existsSync(path.join(REPO, p)),
  );
}

const HARNESS_CLI = "harness/node_modules/@comforge/cli/dist/cli.js";

type Engine = "architecture" | "hygiene" | "security";

/**
 * A published policy engine (`comforge <engine> validate`) over the whole working tree; `root` is
 * the repository it analyzes. Only `pass` with exit 0 is clean: `fail`, `incomplete` (exit 4), a
 * missing policy or a missing harness each fail. A finding counts when the engine marks it
 * blocking (security) or rates it an error (hygiene, architecture); baselined findings do not.
 */
export function checkPolicy(engine: Engine, policy: string, root = REPO): string[] {
  if (!existsSync(path.join(REPO, HARNESS_CLI))) return [HARNESS_MISSING];
  const r = spawnSync(
    process.execPath,
    [path.join(REPO, HARNESS_CLI), engine, "validate", "--policy", policy, "--json"],
    { cwd: root, encoding: "utf8" },
  );
  let report: {
    outcome?: string;
    reasons?: string[];
    message?: string;
    findings?: {
      severity: string;
      rule: string;
      code?: string;
      blocking?: boolean;
      path?: string;
      line?: number;
      message: string;
    }[];
  };
  try {
    report = JSON.parse(r.stdout || r.stderr);
  } catch {
    return [
      `comforge ${engine} validate did not answer (exit ${r.status}): ${(r.stderr || r.stdout).slice(0, 200)}`,
    ];
  }
  if (report.outcome === "pass" && r.status === 0) return [];
  const errors = (report.findings ?? [])
    .filter((f) => (f.blocking ?? f.severity === "error") === true)
    .map(
      (f) =>
        // Security findings are named rule/code (`agent/deny-removed`); hygiene and architecture
        // findings by rule id alone, the format tests and readers already rely on.
        `${f.path ?? policy}${f.line ? `:${f.line}` : ""} ${f.rule}${engine === "security" && f.code ? `/${f.code}` : ""}: ${f.message}`,
    );
  return errors.length
    ? errors
    : [
        `comforge ${engine} validate: ${report.outcome ?? report.message ?? `exit ${r.status}`} ${(report.reasons ?? []).join("; ")}`.trim(),
      ];
}

/** Package boundaries, judged by the published architecture engine. */
export const checkArchitecture = (policy = "comforge.architecture.json", root = REPO) =>
  checkPolicy("architecture", policy, root);

/** Repository hygiene: governance entry points, protected records, pin drift, file size. */
export const checkHygiene = (policy = "comforge.hygiene.json", root = REPO) =>
  checkPolicy("hygiene", policy, root);

/**
 * The security policy's state rules over the whole tree (agent settings, MCP, workflows,
 * manifests, secrets) with the committed baseline. The working tree's own policy applies here;
 * the check against the base branch's policy is `security check --base`, CI's and `comforge
 * verify`'s.
 */
export const checkSecurity = (policy = "comforge.security.json", root = REPO) =>
  checkPolicy("security", policy, root);
