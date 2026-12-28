import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type * as Verification from "@comforge/verification";
import { readWorkingConfig } from "../config.ts";
import { fail } from "../errors.ts";
import { childEnv, type Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
import { loadValidation } from "./validation.ts";

/**
 * `comforge verification`: what an optional, experimental model checker finds out about models of
 * Comforge and about this repository's dependency graph.
 *
 * Advisory: it approves nothing and changes no other command. It is off until the configuration
 * enables it, and it starts only an engine that the owner named, by path and digest, in a file outside
 * every repository. The command line names what is checked, never the configuration: a changed
 * configuration cannot take a check away from an owner's gate. Whatever is not a proof is no success.
 */

export const VERIFICATION_ACTIONS = ["doctor", "check", "compare"] as const;
export const VERIFICATION_SCOPES = ["graph", "policy", "dispatcher", "all"] as const;
const PACKAGE = "@comforge/verification";
export const RUN_SCHEMA = "comforge-verification-run/v1";
const REQUIRED = [
  "readEvidence",
  "createEngine",
  "projectGraph",
  "compareReports",
  "shrinkCase",
  "generateCase",
  "listedRepository",
  "LimitsSchema",
  "QUESTIONS",
  "exitStatus",
  "graphSays",
] as const;

export interface VerificationLoader {
  resolve(specifier: string): string;
  load(specifier: string): Promise<unknown>;
}
const defaultLoader: VerificationLoader = {
  resolve: () => import.meta.resolve(PACKAGE),
  load: () => {
    const specifier = PACKAGE;
    return import(specifier);
  },
};

async function loadVerification(
  loader: VerificationLoader = defaultLoader,
): Promise<typeof Verification> {
  try {
    loader.resolve(PACKAGE);
  } catch {
    return fail(
      "usage",
      `${PACKAGE} is not installed. It is optional: npm install --save-exact ${PACKAGE} (or: bun add --exact ${PACKAGE})`,
      { reason: "verification-not-installed", package: PACKAGE },
    );
  }
  let mod: Record<string, unknown>;
  try {
    mod = (await loader.load(PACKAGE)) as Record<string, unknown>;
  } catch (error) {
    return fail("io", `${PACKAGE} is installed but failed to load: ${(error as Error).message}`, {
      reason: "verification-load-failed",
    });
  }
  const missing = REQUIRED.filter((n) => mod[n] === undefined);
  if (missing.length > 0)
    return fail(
      "io",
      `${PACKAGE} does not provide ${missing.join(", ")}: install the version this CLI pins as its peer`,
      { reason: "verification-incompatible", missing },
    );
  return mod as unknown as typeof Verification;
}

export interface VerificationOptions {
  action: (typeof VERIFICATION_ACTIONS)[number];
  scope?: string;
  seed?: string;
  cases?: string;
  /** For an embedder and tests: the package, the engine and its settings. */
  loader?: VerificationLoader;
  engine?: (options: Verification.EngineOptions) => Verification.VerificationEngine;
  settingsFile?: string;
  signal?: AbortSignal;
}

const number = (
  value: string | undefined,
  name: string,
  otherwise: number,
  max: number,
): number => {
  if (value === undefined) return otherwise;
  const n = Number(value);
  if (!/^\d{1,9}$/.test(value) || n > max) return fail("usage", `${name} is a number up to ${max}`);
  return n;
};

const LABEL = "comforge.architecture.json";
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * What a report of `check --json` claims, for a host that shows evidence (comforge-mcp): null for any other
 * text. Without the optional package it is said that it cannot be read, never what it might mean.
 */
export async function verificationEvidence(
  text: string,
  options: { enabled: boolean; expectHead?: string; loader?: VerificationLoader },
): Promise<Verification.Evidence | { state: "unavailable"; why: string } | null> {
  if (!text.includes('"comforge-verification-report/v1"')) return null;
  // Off is off: nothing of the package is loaded, also not to read what somebody attached.
  if (!options.enabled)
    return { state: "unavailable", why: "verification.engine is not enabled for this repository" };
  let v: typeof Verification;
  try {
    v = await loadVerification(options.loader);
  } catch (error) {
    return { state: "unavailable", why: (error as Error).message };
  }
  return v.readEvidence(text, options.expectHead);
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** The engine has a process group of its own, so what ends this process must end it too. */
export async function verification(rt: Runtime, o: VerificationOptions): Promise<CommandResult> {
  if (o.signal) return ask(rt, o);
  const stop = new AbortController();
  const abort = () => stop.abort();
  // Kept until the engine has ended: a second signal must not end this process before it.
  for (const s of SIGNALS) process.on(s, abort);
  try {
    return await ask(rt, { ...o, signal: stop.signal });
  } finally {
    for (const s of SIGNALS) process.off(s, abort);
  }
}

async function ask(rt: Runtime, o: VerificationOptions): Promise<CommandResult> {
  const v = await loadVerification(o.loader);
  const git = (args: readonly string[]) => {
    // Neither GIT_DIR nor another variable of the caller says which repository this is.
    const r = rt.run("git", [...args], { cwd: rt.cwd, env: childEnv(rt.env) });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const root = git(["rev-parse", "--show-toplevel"]);
  if (!root) return fail("git-failed", "comforge verification needs a Git repository");
  const head = git(["rev-parse", "--verify", "HEAD^{commit}"]);
  if (!head) return fail("git-failed", "the repository has no commit to verify");
  const config = readWorkingConfig(root);
  const chosen = config.verification.engine;
  const options = {
    checkout: root,
    ...(o.settingsFile !== undefined && { settingsFile: o.settingsFile }),
  };
  const engine = (o.engine ?? v.createEngine)(options);
  const disabled = {
    state: "disabled",
    detail: "verification.engine.enabled is not true in comforge.config.json",
  };

  if (o.action === "doctor") {
    const status = await engine.inspect({
      start: chosen?.enabled === true,
      ...(o.signal && { signal: o.signal }),
    });
    const ready = chosen?.enabled === true && status.state === "ready";
    return {
      result: {
        schema: RUN_SCHEMA,
        action: "doctor",
        state: chosen?.enabled ? status.state : "disabled",
        detail: chosen?.enabled ? status.detail : disabled.detail,
        enabled: chosen?.enabled === true,
        engine: status,
        needs: v.ENGINE,
        platforms: v.PLATFORMS,
        settings: o.settingsFile ?? v.settingsPath(),
      },
      ...(!ready && { exit: 4 }),
    };
  }

  const scope = o.scope ?? (o.action === "compare" ? "graph" : "");
  if (!(VERIFICATION_SCOPES as readonly string[]).includes(scope))
    return fail("usage", `verification check --scope <${VERIFICATION_SCOPES.join("|")}>`);
  const base = { schema: RUN_SCHEMA, action: o.action, scope, head, advisory: true };
  const not = (state: string, detail: string): CommandResult => ({
    result: { ...base, state, detail, outcome: "not-run", results: [] },
    exit: 4,
  });
  if (!chosen?.enabled) return not(disabled.state, disabled.detail);
  const limits = v.LimitsSchema.parse(chosen.limits ?? {});
  const repository = `${config.repository.owner}/${config.repository.name}`;

  const status = await engine.inspect(o.signal && { signal: o.signal });
  if (o.signal?.aborted) return not("cancelled", "it was cancelled before anything was asked");
  if (status.state !== "ready") return not(status.state, status.detail);

  // The graph is read from the working tree, so a result names the commit only if they are the same.
  const graphOf = async () => {
    if (git(["status", "--porcelain", "--untracked-files=no"]) !== "")
      return { problem: "the working tree differs from the commit; commit or stash first" };
    // `git status` believes what the index was told; these files may differ without a word.
    const listed = rt.run("git", ["ls-files", "-v", "-z"], { cwd: root, env: childEnv(rt.env) });
    const entries = listed.status === 0 ? listed.stdout.split("\0").filter(Boolean) : null;
    if (!entries) return { problem: "the files of the commit could not be listed" };
    const hidden = entries.filter((e) => !/^H /.test(e)).length;
    if (hidden > 0)
      return {
        problem: `${hidden} files are marked assume-unchanged or skip-worktree, so they may differ from the commit`,
      };
    const tracked = new Set(entries.map((e) => e.slice(2)));
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
    const odd = [...tracked].filter((f) => /[\u0000-\u001f\u007f]/.test(f)).length;
    if (odd > 0)
      return {
        problem: `${odd} files have a control character in their name, which no analyzer reads`,
      };
    const val = await loadValidation();
    let text: string;
    try {
      text = readFileSync(path.join(root, LABEL), "utf8");
    } catch {
      return { problem: `there is no ${LABEL}` };
    }
    let loaded: ReturnType<typeof val.parseArchitecturePolicy>;
    try {
      loaded = val.parseArchitecturePolicy(text, LABEL);
    } catch (error) {
      return { problem: (error as Error).message };
    }
    const repo = val.openRepository(root, {
      git: (args) => {
        const r = rt.run("git", [...args], { cwd: root, env: childEnv(rt.env) });
        return { status: r.status, stdout: r.stdout };
      },
    });
    const graph = (await val.exportArchitectureGraph(repo, loaded)) as Verification.GraphFacts;
    // What was read must be what the commit has: a file that Git does not track, or one behind another
    // file's back, is no part of it.
    const used = new Set(graph.files.map((f) => f.path));
    for (const e of graph.edges)
      if (e.to !== undefined && e.resolution === "resolved") used.add(e.to);
    const foreign = [...used].filter((f) => !tracked.has(f)).length;
    if (git(["rev-parse", "--verify", "HEAD^{commit}"]) !== head)
      return { problem: "the commit changed while it was read; run it again" };
    const hostGaps = foreign > 0 ? [`${foreign} files of the graph are not in the commit`] : [];
    const projection = v.projectGraph(graph, loaded.policy as Verification.PolicyFacts, {
      gaps: hostGaps,
    });
    return { hostGaps, val, repo, loaded, graph, projection };
  };
  const question = (
    q: Verification.Question,
    graph?: { input: Verification.GraphInput; policyDigest: string },
  ) =>
    engine.verify(
      {
        schema: v.INPUT_SCHEMA,
        repository,
        head,
        model: q.model,
        bounds: q.bounds,
        weaken: 0,
        ...(graph && { graph: graph.input, policyDigest: graph.policyDigest }),
      },
      limits,
      o.signal,
    );
  const graphQuestion = v.QUESTIONS.graph[0] as Verification.Question;

  if (o.action === "check") {
    const scopes = scope === "all" ? v.SCOPES : [scope as Verification.Scope];
    const results: Record<string, unknown>[] = [];
    const outcomes: Pick<Verification.VerificationReport, "outcome">[] = [];
    const add = (s: string, says: string, report: Verification.VerificationReport) => {
      results.push({ scope: s, says, report });
      outcomes.push(report);
    };
    for (const s of scopes) {
      if (s !== "graph") {
        for (const q of v.QUESTIONS[s]) add(s, q.says, await question(q));
        continue;
      }
      const g = await graphOf();
      const why = "problem" in g ? [g.problem] : g.projection.ok ? null : g.projection.unsupported;
      if (why || "problem" in g || !g.projection.ok) {
        results.push({ scope: s, says: graphQuestion.says, unsupported: why });
        outcomes.push({ outcome: "unsupported" });
        continue;
      }
      const report = await question(graphQuestion, {
        input: g.projection.input,
        policyDigest: g.loaded.identity.digest,
      });
      const { asked, notCovered, tolerated } = g.projection;
      add(s, v.graphSays(asked), report);
      Object.assign(results.at(-1) as object, { notCovered, tolerated });
    }
    const exit = v.exitStatus(outcomes);
    const outcome = exit === 0 ? "proved" : exit === 1 ? "counterexample" : "incomplete";
    return { result: { ...base, state: "completed", outcome, results }, ...(exit && { exit }) };
  }

  // compare: this repository's graph, then a seeded series of small random ones.
  if (scope !== "graph") return fail("usage", "verification compare takes --scope graph only");
  const seed = number(o.seed, "--seed", 232, 999_999_999);
  const count = number(o.cases, "--cases", 100, 5000);
  const g = await graphOf();
  if ("problem" in g) return not("not-comparable", g.problem as string);
  const { val } = g;
  const both = async (c: Verification.Case): Promise<Verification.Comparison> => {
    const text = JSON.stringify(c.policy);
    const p = v.projectGraph(c.graph, c.policy);
    if (!p.ok) return { result: "not-comparable", why: p.unsupported.join("; ") };
    const repo = v.listedRepository(
      c.graph.files.map((f) => f.path),
      "0".repeat(64),
    );
    const engineReport = await val.runArchitecture({
      repo,
      loaded: val.parseArchitecturePolicy(text, LABEL),
      mode: "validate",
      graph: val.parseGraph(c.graph),
    });
    const oracle = await question(graphQuestion, { input: p.input, policyDigest: sha256(text) });
    return v.compareReports(engineReport as unknown as Verification.EngineReport, oracle);
  };
  let repositoryResult: Verification.Comparison;
  // Only the oracle is told what the commit has, so there is nothing to compare over other files.
  if (g.hostGaps.length > 0)
    repositoryResult = { result: "not-comparable", why: g.hostGaps.join("; ") };
  else if (g.projection.ok) {
    const engineReport = await val.runArchitecture({
      repo: g.repo,
      loaded: g.loaded,
      mode: "validate",
    });
    const oracle = await question(graphQuestion, {
      input: g.projection.input,
      policyDigest: g.loaded.identity.digest,
    });
    repositoryResult = v.compareReports(
      engineReport as unknown as Verification.EngineReport,
      oracle,
    );
  } else repositoryResult = { result: "not-comparable", why: g.projection.unsupported.join("; ") };
  const tally = { agree: 0, disagree: 0, "not-comparable": 0 };
  let reproducer: Record<string, unknown> | null = null;
  for (let i = 0; i < count && !o.signal?.aborted; i++) {
    const c = v.generateCase(seed, i);
    const r = await both(c);
    tally[r.result]++;
    if (r.result !== "disagree" || reproducer) continue;
    const { smallest, tries } = await v.shrinkCase(
      c as Verification.Case,
      async (x) => (await both(x)).result === "disagree",
    );
    reproducer = { case: c.id, tries, smallest, comparison: await both(smallest) };
  }
  const disagree = tally.disagree > 0 || repositoryResult.result === "disagree";
  const complete = tally.agree === count && repositoryResult.result === "agree";
  return {
    result: {
      ...base,
      state: "completed",
      outcome: disagree ? "disagree" : complete ? "agree" : "incomplete",
      note: "a disagreement does not say which engine is wrong",
      seed,
      cases: count,
      repository: repositoryResult,
      generated: tally,
      reproducer,
      engine: status,
    },
    ...(disagree ? { exit: 1 } : !complete && { exit: 4 }),
  };
}

const MARK: Record<string, string> = { proved: "proved", counterexample: "COUNTEREXAMPLE" };

/** Human rendering; `--json` prints the result itself. */
export function renderVerification(result: Record<string, unknown>): string {
  const lines = [
    `comforge verification ${String(result.action)}: ${String(result.outcome ?? result.state)} (advisory, experimental)`,
  ];
  if (result.detail) lines.push(`  ${String(result.detail)}`);
  const reports = (
    (result.results ?? []) as { report?: Verification.VerificationReport }[]
  ).flatMap((r) => (r.report ? [r.report] : []));
  const how =
    (result.engine as Verification.EngineStatus | undefined)?.containment ??
    reports.find((r) => r.engine?.containment)?.engine.containment;
  if (how)
    lines.push(
      how === "none"
        ? "  NOT CONTAINED: this system offers no way that works here to take the network and the files away from the engine; only its compiler promises that it uses neither"
        : `  contained by ${how}: no network, no files but the system's libraries, no other program`,
    );
  for (const r of (result.results ?? []) as {
    scope: string;
    says: string;
    unsupported?: string[];
    notCovered?: string[];
    tolerated?: string[];
    report?: Verification.VerificationReport;
  }[]) {
    const p = r.report;
    if (!p) {
      lines.push(`  ${r.scope}: not judged: ${(r.unsupported ?? []).join("; ")}`);
      continue;
    }
    lines.push(`  ${p.model}: ${MARK[p.outcome] ?? p.outcome}${p.reason ? ` (${p.reason})` : ""}`);
    lines.push(`    asked: ${r.says}`);
    lines.push(
      `    ${p.states} states, ${p.transitions} transitions${p.complete ? ", all of them" : ", not all"}`,
    );
    if (p.outcome !== "proved" && p.detail) lines.push(`    ${p.detail}`);
    if (p.property) lines.push(`    broken: ${p.property}`);
    p.witness.slice(1).forEach((s, i) => {
      lines.push(`    ${i + 1}. ${s.action}`);
    });
    for (const i of p.imports.slice(0, 20))
      lines.push(`    ${i.from} imports ${i.to}: ${i.fromDomain} may not import ${i.toDomain}`);
    for (const c of p.circles.slice(0, 20)) lines.push(`    circle: ${c.path.join(" -> ")}`);
    for (const g of p.gaps) lines.push(`    missing: ${g}`);
    if (r.tolerated?.length)
      lines.push(`    incomplete, and let pass by the policy: ${r.tolerated.join("; ")}`);
    if (r.notCovered?.length) lines.push(`    rules it does not cover: ${r.notCovered.join(", ")}`);
  }
  if (result.action === "compare" && result.generated)
    lines.push(
      `  this repository: ${JSON.stringify(result.repository)}`,
      `  seed ${String(result.seed)}: ${JSON.stringify(result.generated)}`,
      ...(result.reproducer ? [`  reproducer: ${JSON.stringify(result.reproducer)}`] : []),
    );
  return `${lines.join("\n")}\n`;
}
