import { loadSecurity } from "../commands/security.ts";
import { loadValidation } from "../commands/validation.ts";
import { CONFIG_FILE, type ComforgeConfig, trustedChanges } from "../config.ts";
import { onboardingReport } from "../diagnostics.ts";
import { CliError } from "../errors.ts";
import { gitRun, type Runtime } from "../runtime.ts";
import { AUDIT_CONFIG_FILE, type AuditConfig, globMatch } from "./config.ts";
import {
  type AuditScope,
  type AuditSeverity,
  type CheckState,
  safePath,
  sha256Hex,
} from "./contracts.ts";
import { linkTarget, type MarkdownFacts, markdownFacts } from "./docs.ts";
import type { Snapshot } from "./snapshot.ts";

/**
 * The deterministic checks: each reads the pinned commit and normalizes what an existing engine
 * or a small parser says. None runs a command of the repository, asks the network or writes. A
 * check that lacks a fact says so (`incomplete`, `not-checked`, `not-applicable`); its silence is
 * never a pass.
 */

export interface RawFinding {
  ruleId: string;
  severity: AuditSeverity;
  title: string;
  explanation: string;
  remediation: string;
  path?: string;
  line?: number;
  endLine?: number;
  /** What it is about, without a line number or a commit: part of its identity. */
  subject: string;
  /** Its identity does not include `path`: the finding is about several files at once. */
  anywhere?: boolean;
  confidence?: "low" | "medium" | "high";
  advisory?: boolean;
}

export interface CheckOutcome {
  state: Extract<
    CheckState,
    "pass" | "findings" | "incomplete" | "not-applicable" | "not-checked" | "failed"
  >;
  reasonCode?: string;
  note?: string;
  coverage?: { checked: number; expected: number };
  findings: RawFinding[];
}

export interface CheckContext {
  rt: Runtime;
  /** The real checkout: read through Git at pinned commits only. */
  root: string;
  snap: Snapshot;
  /** The repository's own configuration at the audited commit; null when it has none (or bad). */
  config: ComforgeConfig | null;
  configProblem: boolean;
  /** The trusted base's configuration, which decides what a change is judged by. */
  trusted: { commit: string; text: string; config: ComforgeConfig } | null;
  base: string | null;
  audit: AuditConfig | null;
  resolvable(specifier: string): boolean;
  /** The installed policy engine's version; null without it. Its rules are part of a result. */
  engineVersion: string | null;
  /** A partial clone: some objects are only on the remote, which an audit never asks. */
  partial: boolean;
}

export interface CheckDefinition {
  id: string;
  scope: AuditScope;
  title: string;
  requires: readonly string[];
  /** Bumped when the check's rules change: results of two versions are not compared. */
  version: string;
  /** Known before a run: whether it can run on this commit. */
  availability(c: CheckContext): {
    availability: "available" | "blocked" | "not-applicable";
    reasonCode?: string;
  };
  /** The text of every input besides the commit that decides its result. */
  configuration(c: CheckContext): string;
  run(c: CheckContext): Promise<CheckOutcome>;
}

const VENDORED =
  /(?:^|\/)(?:node_modules|vendor|third_party|dist|build|target|\.git|fixtures|__fixtures__|testdata|__snapshots__)\//;
const SOURCE =
  /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|py|go|rs|rb|java|kt|swift|c|cc|cpp|h|hpp|cs|php|scala)$/;
const TEST =
  /(?:^|\/)(?:tests?|__tests__|spec|e2e)\/|(?:\.|_|-)(?:test|spec)\.[a-z]+$|(?:^|\/)test_[^/]+\.py$|Tests?\.(?:java|kt|cs|swift)$/;

const done = (
  findings: RawFinding[],
  extra: Omit<Partial<CheckOutcome>, "findings" | "state"> = {},
): CheckOutcome => ({ state: findings.length > 0 ? "findings" : "pass", findings, ...extra });
const none = (
  state: "not-applicable" | "not-checked" | "incomplete" | "failed",
  reasonCode: string,
  note: string,
): CheckOutcome => ({ state, reasonCode, note, findings: [] });
const available = () => ({ availability: "available" as const });
const blocked = (reasonCode: string) => ({ availability: "blocked" as const, reasonCode });
const inapplicable = (reasonCode: string) => ({
  availability: "not-applicable" as const,
  reasonCode,
});
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function documents(c: CheckContext): string[] {
  const exclude = c.audit?.documentation?.exclude ?? [];
  return [...c.snap.entries]
    .filter(([, e]) => e.mode === "100644" || e.mode === "100755")
    .map(([p]) => p)
    .filter(
      (p) =>
        /\.(?:md|markdown)$/i.test(p) && !VENDORED.test(p) && !exclude.some((g) => globMatch(p, g)),
    )
    .sort();
}

/** Parsed once per snapshot: several checks and every link target read the same facts. */
const parsed = new WeakMap<Snapshot, Map<string, MarkdownFacts | null>>();
function factsOf(c: CheckContext, p: string): MarkdownFacts | null {
  let all = parsed.get(c.snap);
  if (!all) {
    all = new Map();
    parsed.set(c.snap, all);
  }
  const known = all.get(p);
  if (known !== undefined) return known;
  const text = c.snap.text(p);
  const facts = text === null ? null : markdownFacts(text);
  all.set(p, facts);
  return facts;
}

const hasDocuments = (c: CheckContext) =>
  documents(c).length > 0 ? available() : inapplicable("NO_DOCUMENTS");

const docsConfiguration = (c: CheckContext) => JSON.stringify(c.audit?.documentation ?? null);

const links: CheckDefinition = {
  id: "documentation.links",
  scope: "documentation",
  title: "Internal links and heading anchors",
  requires: ["Markdown files"],
  version: "1",
  availability: hasDocuments,
  configuration: docsConfiguration,
  async run(c) {
    const docs = documents(c);
    const findings: RawFinding[] = [];
    let checked = 0;
    for (const doc of docs) {
      const facts = factsOf(c, doc);
      if (!facts) continue;
      checked++;
      for (const link of facts.links) {
        const t = linkTarget(doc, link.target);
        if (t.kind !== "internal") continue;
        const at = { path: doc, line: link.line, subject: link.target };
        if (!c.snap.has(t.path)) {
          findings.push({
            ...at,
            ruleId: "documentation/broken-link",
            severity: "medium",
            title: `Broken link to ${t.path}`,
            explanation: `${doc} links to ${link.target}, and the commit has no such file or directory.`,
            remediation: `Point the link at the file's present path, or remove it.`,
          });
          continue;
        }
        if (t.anchor === null || !/\.(?:md|markdown)$/i.test(t.path)) continue;
        const target = factsOf(c, t.path);
        // A line reference on a rendered document is GitHub's own, not a heading.
        if (!target || /^L\d+/.test(t.anchor)) continue;
        if (!target.anchors.has(t.anchor) && !target.anchors.has(t.anchor.toLowerCase()))
          findings.push({
            ...at,
            ruleId: "documentation/broken-anchor",
            severity: "low",
            title: `No heading for #${t.anchor}`,
            explanation: `${doc} links to #${t.anchor} in ${t.path}, which has no heading or anchor of that name.`,
            remediation: "Use the heading's present anchor, or restore the heading.",
          });
      }
    }
    const out = done(findings, { coverage: { checked, expected: docs.length } });
    return checked < docs.length
      ? { ...out, state: "incomplete", reasonCode: "FILES_UNREADABLE" }
      : out;
  },
};

const orientation: CheckDefinition = {
  id: "documentation.readme",
  scope: "documentation",
  title: "A README at the root",
  requires: [],
  version: "1",
  availability: (c) => (c.snap.entries.size > 0 ? available() : inapplicable("EMPTY_REPOSITORY")),
  configuration: () => "",
  async run(c) {
    const readme = [...c.snap.entries.keys()].find((p) => /^readme(?:\.[a-z]+)?$/i.test(p));
    if (!readme)
      return done([
        {
          ruleId: "documentation/readme-missing",
          severity: "medium",
          title: "The repository has no README",
          explanation:
            "The commit's root holds no README file, so a new reader has no entry point.",
          remediation: "Add a README that says what the project is and how to build and test it.",
          subject: "README",
        },
      ]);
    if ((c.snap.text(readme) ?? "").trim().length < 40)
      return done([
        {
          ruleId: "documentation/readme-empty",
          severity: "low",
          title: "The README says almost nothing",
          explanation: `${readme} holds fewer than 40 characters.`,
          remediation: "Say what the project is and how to build and test it.",
          path: readme,
          line: 1,
          subject: "README",
        },
      ]);
    return done([]);
  },
};

function packageScripts(c: CheckContext): {
  names: Set<string>;
  manifests: string[];
  bad: string[];
} {
  const names = new Set<string>();
  const bad: string[] = [];
  const manifests = [...c.snap.entries.keys()].filter(
    (p) => /(?:^|\/)package\.json$/.test(p) && !VENDORED.test(p),
  );
  for (const m of manifests)
    try {
      const scripts = (JSON.parse(c.snap.text(m) ?? "") as { scripts?: unknown }).scripts;
      for (const n of Object.keys((scripts as object) ?? {})) names.add(n);
    } catch {
      bad.push(m);
    }
  return { names, manifests, bad };
}

const commands: CheckDefinition = {
  id: "documentation.commands",
  scope: "documentation",
  title: "Documented package scripts exist",
  requires: ["package.json", "Markdown files"],
  version: "1",
  availability: (c) =>
    documents(c).length === 0
      ? inapplicable("NO_DOCUMENTS")
      : packageScripts(c).manifests.length === 0
        ? inapplicable("NO_PACKAGE_MANIFEST")
        : available(),
  configuration: docsConfiguration,
  async run(c) {
    const { names, bad } = packageScripts(c);
    const docs = documents(c);
    const findings: RawFinding[] = [];
    let checked = 0;
    for (const doc of docs) {
      const facts = factsOf(c, doc);
      if (!facts) continue;
      checked++;
      // A history or an example of another project is not an instruction for this one.
      if (/(?:^|\/)changelog/i.test(doc)) continue;
      for (const s of facts.scripts)
        if (!names.has(s.name))
          findings.push({
            ruleId: "documentation/unknown-script",
            severity: "medium",
            title: `Documented script "${s.name}" does not exist`,
            explanation: `${doc} tells the reader to run the package script "${s.name}", and no package.json in the commit defines it.`,
            remediation: "Name the present script, or restore it.",
            path: doc,
            line: s.line,
            subject: s.name,
            confidence: "medium",
          });
    }
    const out = done(findings, { coverage: { checked, expected: docs.length } });
    if (bad.length > 0)
      return {
        ...out,
        state: "incomplete",
        reasonCode: "MANIFEST_INVALID",
        note: `not valid JSON: ${bad.slice(0, 3).join(", ")}`,
      };
    return checked < docs.length
      ? { ...out, state: "incomplete", reasonCode: "FILES_UNREADABLE" }
      : out;
  },
};

const DECISION = /(?:^|\/)(?:decisions|adrs?)\/(\d{3,4})[-_][^/]+\.md$/i;
const decisionFiles = (c: CheckContext) => documents(c).filter((p) => DECISION.test(p));
const decisions: CheckDefinition = {
  id: "documentation.decisions",
  scope: "documentation",
  title: "Decision records",
  requires: ["numbered decision records"],
  version: "1",
  availability: (c) =>
    decisionFiles(c).length > 0 ? available() : inapplicable("NO_DECISION_RECORDS"),
  configuration: docsConfiguration,
  async run(c) {
    const files = decisionFiles(c);
    const findings: RawFinding[] = [];
    const byNumber = new Map<string, string>();
    for (const f of files) {
      const number = (DECISION.exec(f) as RegExpExecArray)[1] as string;
      const key = `${f.slice(0, f.lastIndexOf("/"))}/${number}`;
      const other = byNumber.get(key);
      if (other)
        findings.push({
          ruleId: "documentation/decision-number-reused",
          severity: "low",
          title: `Decision ${number} is used twice`,
          explanation: `${other} and ${f} carry the same number, so a reference to decision ${number} is ambiguous.`,
          remediation: "Renumber the newer record and update references to it.",
          path: f,
          line: 1,
          subject: number,
        });
      else byNumber.set(key, f);
      const text = c.snap.text(f) ?? "";
      if (!/\bstatus\b/i.test(text))
        findings.push({
          ruleId: "documentation/decision-status-missing",
          severity: "info",
          title: `Decision ${number} states no status`,
          explanation: `${f} does not say whether it is proposed, accepted or superseded.`,
          remediation: "State the record's status near its title.",
          path: f,
          line: 1,
          subject: "status",
          advisory: true,
        });
    }
    return done(findings, { coverage: { checked: files.length, expected: files.length } });
  },
};

// ── The policy engines (@comforge/validation) ───────────────────────────────────────────────

interface EngineReport {
  outcome: string;
  summary: Record<string, number>;
  findings: {
    rule: string;
    type?: string;
    severity: string;
    path?: string;
    line?: number;
    code?: string;
    subject?: string;
    status?: string;
    message: string;
    remediation?: string;
  }[];
  reasons: string[];
  coverage?: { status: string; files: number; parsed?: number }[];
}

/** A message without what varies while the problem stays: positions, counts, "and 2 other files". */
export const stableSubject = (message: string): string =>
  message.replace(/ and \d+ other \w+( of the same package)?/g, "").replace(/\d+/g, "#");
const ruleName = (s: string) => s.replace(/[^A-Za-z0-9._:/-]/g, "-").slice(0, 100);
const known = (c: CheckContext, p?: string) =>
  p !== undefined && safePath(p) && c.snap.entries.has(p) ? p : undefined;

function fromEngine(
  c: CheckContext,
  engine: string,
  r: EngineReport,
  severity: { error: AuditSeverity; warning: AuditSeverity },
): CheckOutcome {
  const findings = r.findings
    .filter((f) => f.status === undefined || ["new", "existing", "unknown"].includes(f.status))
    .map((f): RawFinding => {
      const at = known(c, f.path);
      return {
        ruleId: `${engine}/${ruleName(f.rule)}${f.code ? `/${ruleName(f.code)}` : ""}`,
        severity: f.severity === "error" ? severity.error : severity.warning,
        title: f.message.split("\n")[0]?.slice(0, 300) || f.rule,
        explanation: `The repository's ${engine} policy, rule ${f.rule}: ${f.message}`,
        remediation: f.remediation ?? "Fix what the rule names; never relax the policy to pass it.",
        ...(at ? { path: at, ...(f.line ? { line: f.line } : {}) } : {}),
        // The message, without positions, says what a path-less finding is about.
        subject: f.subject ?? stableSubject(f.message),
      };
    });
  const parts = (r.coverage ?? []).filter((x) => x.parsed !== undefined);
  const expected = parts.reduce((n, x) => n + x.files, 0);
  const checked = Math.min(
    expected,
    parts.reduce((n, x) => n + (x.parsed ?? 0), 0),
  );
  const out = done(findings, expected > 0 ? { coverage: { checked, expected } } : {});
  // Missing facts stay visible beside the findings that were made.
  return r.outcome === "incomplete" || r.reasons.length > 0
    ? {
        ...out,
        state: "incomplete",
        reasonCode: "ENGINE_INCOMPLETE",
        note: r.reasons.join("; ").slice(0, 600),
      }
    : out;
}

/** An engine's refusal as a check state: an absent package or a bad policy is not a finding. */
function engineProblem(error: unknown): CheckOutcome {
  if (error instanceof CliError) {
    const reason = String(error.detail.reason ?? "");
    return reason === "validation-not-installed"
      ? none("not-checked", "VALIDATION_PACKAGE_MISSING", error.message.slice(0, 600))
      : none("incomplete", "ENGINE_UNAVAILABLE", error.message.slice(0, 600));
  }
  const e = error as { name?: string; message?: string };
  return none(
    "incomplete",
    e.name === "PolicyError" ? "POLICY_INVALID" : "ENGINE_FAILED",
    (e.message ?? "the engine failed").slice(0, 600),
  );
}

function policyCheck(engine: "architecture" | "hygiene", title: string): CheckDefinition {
  const file = `comforge.${engine}.json`;
  return {
    id: `architecture.${engine === "architecture" ? "policy" : "hygiene"}`,
    scope: "architecture",
    title,
    requires: [file, "@comforge/validation"],
    version: "1",
    availability: (c) =>
      !c.snap.entries.has(file)
        ? inapplicable("POLICY_MISSING")
        : c.resolvable("@comforge/validation")
          ? available()
          : blocked("VALIDATION_PACKAGE_MISSING"),
    configuration: (c) => c.snap.text(file) ?? "",
    async run(c) {
      const text = c.snap.text(file);
      if (text === null) return none("incomplete", "POLICY_UNREADABLE", `${file} is not readable`);
      try {
        const v = await loadValidation();
        // An analyzer may start Cargo in the snapshot: nothing there may choose what it runs.
        c.snap.restrict();
        const loaded =
          engine === "hygiene"
            ? v.parseHygienePolicy(text, file)
            : v.parseArchitecturePolicy(text, file);
        const repo = v.openRepository(c.snap.dir, { git: c.snap.gitRunner });
        const run = engine === "hygiene" ? v.runHygiene : v.runArchitecture;
        const report = (await run({ repo, loaded, mode: "validate" })) as unknown as EngineReport;
        return fromEngine(c, engine, report, { error: "high", warning: "low" });
      } catch (error) {
        return engineProblem(error);
      }
    },
  };
}

const SECURITY_POLICY = "comforge.security.json";
/** Used only where the repository has no policy of its own: credentials and agent permissions. */
const MINIMAL_SECURITY = JSON.stringify({
  schema: "comforge-security-policy/v1",
  rules: [
    { id: "secrets", type: "secrets", action: "deny" },
    { id: "agent-permissions", type: "agent-permissions", action: "deny" },
  ],
});

const securityTree: CheckDefinition = {
  id: "security.tree",
  scope: "security",
  title: "Credentials, agent permissions and workflows in the tree",
  requires: ["@comforge/validation"],
  version: "1",
  availability: (c) =>
    c.snap.entries.size === 0
      ? inapplicable("EMPTY_REPOSITORY")
      : c.resolvable("@comforge/validation")
        ? available()
        : blocked("VALIDATION_PACKAGE_MISSING"),
  configuration: (c) => c.snap.text(SECURITY_POLICY) ?? MINIMAL_SECURITY,
  async run(c) {
    try {
      const v = await loadSecurity();
      const own = c.snap.text(SECURITY_POLICY);
      const report = (await v.runSecurity({
        repo: v.openRepository(c.snap.dir, { git: c.snap.gitRunner }),
        git: c.snap.gitRunner,
        mode: "validate",
        scanners: false,
        today: new Date(c.rt.now()).toISOString().slice(0, 10),
        ...(own === null ? { policyText: MINIMAL_SECURITY, policyPath: "built-in" } : {}),
      })) as unknown as EngineReport;
      const out = fromEngine(c, "security", report, { error: "high", warning: "medium" });
      return own === null
        ? {
            ...out,
            note: "The repository has no security policy: only credentials and agent permissions were read. Dependencies were not scanned.",
          }
        : { ...out, note: out.note ?? "Dependency scanners are not run by an audit." };
    } catch (error) {
      return engineProblem(error);
    }
  },
};

const securityChange: CheckDefinition = {
  id: "security.change",
  scope: "security",
  title: "Policy weakened against the trusted base",
  requires: ["a security policy on the trusted base", "@comforge/validation"],
  version: "1",
  availability: (c) =>
    !c.base
      ? inapplicable("NO_TRUSTED_BASE")
      : c.partial
        ? blocked("PARTIAL_CLONE")
        : c.base === c.snap.commit
          ? inapplicable("SAME_AS_BASE")
          : gitRun(c.rt, c.root, ["cat-file", "-e", `${c.base}:${SECURITY_POLICY}`]).status !== 0
            ? inapplicable("POLICY_NOT_ON_BASE")
            : c.resolvable("@comforge/validation")
              ? available()
              : blocked("VALIDATION_PACKAGE_MISSING"),
  configuration: (c) =>
    `${c.base}\n${c.base ? gitRun(c.rt, c.root, ["show", `${c.base}:${SECURITY_POLICY}`]).stdout : ""}`,
  async run(c) {
    try {
      const v = await loadSecurity();
      const report = (await v.runSecurity({
        repo: v.openRepository(c.root, {
          git: (args) => {
            const r = gitRun(c.rt, c.root, args);
            return { status: r.status, stdout: r.stdout };
          },
        }),
        mode: "check",
        base: c.base as string,
        head: c.snap.commit,
        scanners: false,
        today: new Date(c.rt.now()).toISOString().slice(0, 10),
      })) as unknown as EngineReport;
      const fresh = { ...report, findings: report.findings.filter((f) => f.status !== "existing") };
      const out = fromEngine(c, "security-change", fresh, { error: "high", warning: "medium" });
      return report.outcome === "skipped" ? { ...out, state: "pass" } : out;
    } catch (error) {
      return engineProblem(error);
    }
  },
};

// ── Validation ──────────────────────────────────────────────────────────────────────────────

const configuration = (c: CheckContext) => c.snap.text(CONFIG_FILE) ?? "";

const validationCommands: CheckDefinition = {
  id: "validation.commands",
  scope: "validation",
  title: "Configured validation commands",
  requires: [CONFIG_FILE],
  version: "1",
  availability: (c) =>
    c.config ? available() : c.configProblem ? available() : inapplicable("CONFIG_MISSING"),
  configuration,
  async run(c) {
    if (!c.config)
      return none("incomplete", "CONFIG_INVALID", `${CONFIG_FILE} at this commit is not valid`);
    const list = c.config.validation?.commands ?? [];
    const { names } = packageScripts(c);
    const findings: RawFinding[] = [];
    if (list.length === 0)
      findings.push({
        ruleId: "validation/no-commands",
        severity: "high",
        title: "No validation command is configured",
        explanation: `${CONFIG_FILE} names no validation command, so verification proves nothing about a change.`,
        remediation: "Add the repository's test, type and lint commands to validation.commands.",
        path: CONFIG_FILE,
        line: 1,
        subject: "validation.commands",
      });
    for (const v of list) {
      const [program, verb, script] = v.run;
      if (
        ["npm", "pnpm", "yarn", "bun"].includes(program ?? "") &&
        verb === "run" &&
        script &&
        /^[A-Za-z0-9][\w:.-]*$/.test(script) &&
        !script.includes("/") &&
        !script.endsWith(".ts") &&
        !names.has(script)
      )
        findings.push({
          ruleId: "validation/unknown-script",
          severity: "high",
          title: `Validation command "${v.name}" runs a script that does not exist`,
          explanation: `${CONFIG_FILE} runs the package script "${script}", and no package.json in the commit defines it.`,
          remediation: "Name the present script, or restore it.",
          path: CONFIG_FILE,
          line: 1,
          subject: v.name,
        });
    }
    return done(findings, {
      note: `${plural(list.length, "command")} configured; an audit does not run them.`,
    });
  },
};

const CI_FILES =
  /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|\.circleci\/config\.yml|azure-pipelines\.yml|Jenkinsfile|\.travis\.yml|bitbucket-pipelines\.yml|\.buildkite\/.+\.ya?ml)$/;
const RUNS_TESTS =
  /\b(?:test|tests|pytest|vitest|jest|tox|nox|ctest|rspec|verify)\b|\bgo\s+(?:test|vet)\b|\bmake\s+check\b/i;

const validationCi: CheckDefinition = {
  id: "validation.ci",
  scope: "validation",
  title: "Continuous integration runs tests",
  requires: [],
  version: "1",
  availability: (c) =>
    c.snap.files.some((f) => SOURCE.test(f)) ? available() : inapplicable("NO_SOURCE_FILES"),
  configuration: () => "",
  async run(c) {
    const files = c.snap.files.filter((f) => CI_FILES.test(f));
    if (files.length === 0)
      return done([
        {
          ruleId: "validation/no-ci",
          severity: "medium",
          title: "No CI configuration was found",
          explanation:
            "The commit has no workflow of a CI provider this check knows, so nothing shows that changes are checked before a merge.",
          remediation:
            "Add a workflow that runs the repository's validation commands on every change.",
          subject: "ci",
          confidence: "medium",
        },
      ]);
    if (!files.some((f) => RUNS_TESTS.test(c.snap.text(f) ?? "")))
      return done([
        {
          ruleId: "validation/ci-without-tests",
          severity: "medium",
          title: "No CI workflow appears to run tests",
          explanation: `None of ${plural(files.length, "workflow file")} names a test command this check recognises.`,
          remediation: "Run the test command in CI, or name the script that does so.",
          path: files[0] as string,
          line: 1,
          subject: "tests",
          confidence: "low",
          advisory: true,
        },
      ]);
    return done([], { coverage: { checked: files.length, expected: files.length } });
  },
};

const ASSERTS =
  /\b(?:expect|assert\w*|should|must|require|verify|check|t\.(?:Error|Fatal|Fail)\w*|XCTAssert\w*|#expect|raises|toMatchSnapshot)\b/;
const TEST_CASE =
  /\b(?:test|it)\s*(?:\.\w+)*\s*\(|\bdef\s+test_|\bfunc\s+Test[A-Z_]|#\[test\]|@Test\b/;

const validationTests: CheckDefinition = {
  id: "validation.tests",
  scope: "validation",
  title: "Tests exist, assert and are not narrowed",
  requires: ["source files"],
  version: "1",
  availability: (c) =>
    c.snap.files.some((f) => SOURCE.test(f) && !VENDORED.test(f))
      ? available()
      : inapplicable("NO_SOURCE_FILES"),
  configuration: () => "",
  async run(c) {
    const source = c.snap.files.filter((f) => SOURCE.test(f) && !VENDORED.test(f));
    const tests = source.filter((f) => TEST.test(f));
    const inline = source.some((f) => f.endsWith(".rs") && /#\[test\]/.test(c.snap.text(f) ?? ""));
    const findings: RawFinding[] = [];
    if (tests.length === 0 && !inline)
      findings.push({
        ruleId: "validation/no-tests",
        severity: "high",
        title: "No test file was found",
        explanation: `The commit has ${plural(source.length, "source file")} and no file with a test name or in a test directory.`,
        remediation: "Add tests for the behaviour a change must not break, and run them in CI.",
        subject: "tests",
        confidence: "medium",
      });
    for (const f of tests) {
      const text = c.snap.text(f) ?? "";
      if (!TEST_CASE.test(text)) continue;
      const lines = text.split("\n");
      const only = lines.findIndex((l) => /^\s*(?:describe|test|it)\.only\s*\(/.test(l));
      if (only >= 0)
        findings.push({
          ruleId: "validation/focused-test",
          severity: "high",
          title: "A focused test hides the others",
          explanation: `${f} marks a test with .only, so the rest of its file is not run.`,
          remediation: "Remove .only.",
          path: f,
          line: only + 1,
          subject: "only",
        });
      if (!ASSERTS.test(text))
        findings.push({
          ruleId: "validation/no-assertion",
          severity: "low",
          title: "A test file with no recognised assertion",
          explanation: `${f} defines tests, and no assertion this check recognises is in it.`,
          remediation: "Assert the behaviour, or ignore this if a helper asserts it.",
          path: f,
          line: lines.findIndex((l) => TEST_CASE.test(l)) + 1,
          subject: "assertion",
          confidence: "low",
          advisory: true,
        });
    }
    return done(findings, {
      coverage: { checked: tests.length, expected: tests.length },
      note: "Coverage is not measured: an audit does not run tests.",
    });
  },
};

const validationTdd: CheckDefinition = {
  id: "validation.tdd",
  scope: "validation",
  title: "Test-first policy",
  requires: [CONFIG_FILE],
  version: "1",
  availability: (c) => (c.config || c.configProblem ? available() : inapplicable("CONFIG_MISSING")),
  configuration,
  async run(c) {
    if (!c.config)
      return none("incomplete", "CONFIG_INVALID", `${CONFIG_FILE} at this commit is not valid`);
    const tdd = c.config.workflow.tdd;
    // Opt-in: being off is the owner's choice, never a defect.
    return done([], {
      reasonCode: `TDD_${tdd.mode.toUpperCase()}`,
      note: tdd.runner
        ? `A ${tdd.runner.kind} runner is configured; the default mode is ${tdd.mode}.`
        : "Not configured. Test-first work is opt-in, so this is not a finding.",
    });
  },
};

// ── Agent readiness ─────────────────────────────────────────────────────────────────────────

const onboarding: CheckDefinition = {
  id: "agent-readiness.onboarding",
  scope: "agent-readiness",
  title: "Setup, skills, hooks and policies (doctor)",
  requires: [],
  version: "1",
  availability: (c) => (c.snap.entries.size > 0 ? available() : inapplicable("EMPTY_REPOSITORY")),
  configuration: (c) => `${configuration(c)}\n${c.trusted?.text ?? ""}`,
  async run(c) {
    if (c.configProblem)
      return none("incomplete", "CONFIG_INVALID", `${CONFIG_FILE} at this commit is not valid`);
    const report = onboardingReport(c.snap.runtime, {
      root: c.snap.dir,
      working: c.config,
      trustedText: c.trusted?.text ?? null,
      trustedChanged: c.config && c.trusted ? trustedChanges(c.trusted.config, c.config) : [],
      // Facts about this computer and its credentials are doctor's, not the commit's.
      lifecycleReady: false,
      credentialPresent: false,
      missingTools: [],
      resolvable: () => true,
      offline: true,
    });
    const MACHINE = new Set(["CREDENTIAL_MISSING", "AUTHORIZATION_MISSING", "LIFECYCLE_NOT_READY"]);
    const findings: RawFinding[] = [];
    let unknown = 0;
    for (const cap of report.capabilities) {
      if (cap.status === "unknown") unknown++;
      if ((cap.status !== "blocked" && cap.status !== "recommended") || MACHINE.has(cap.reasonCode))
        continue;
      const at = known(
        c,
        cap.evidence.find((e) => c.snap.entries.has(e)),
      );
      const begun = cap.status === "blocked" && cap.evidence.length > 0;
      findings.push({
        ruleId: `agent-readiness/${cap.id}/${ruleName(cap.reasonCode)}`,
        // Begun and broken is a problem; an optional capability nobody set up is a suggestion.
        severity: begun ? "medium" : "info",
        title: `${cap.id}: ${cap.reason}`.slice(0, 300),
        explanation: `doctor reports ${cap.id} as ${cap.status} (${cap.reasonCode}): ${cap.reason}.`,
        remediation: cap.remediation ?? cap.prerequisites.join("; ") ?? "See comforge doctor.",
        ...(at ? { path: at, line: 1 } : {}),
        subject: cap.id,
        ...(begun ? {} : { advisory: true }),
      });
    }
    for (const f of findings) if (f.remediation === "") f.remediation = "See comforge doctor.";
    const total = report.capabilities.length;
    return {
      ...done(findings, {
        coverage: { checked: total - unknown, expected: total },
        note: `Setup state of the commit: ${report.state}. Credentials and tools of this computer are not judged here; run comforge doctor.`,
      }),
      ...(unknown > 0 ? { state: "incomplete" as const, reasonCode: "CAPABILITY_UNKNOWN" } : {}),
    };
  },
};

const INSTRUCTIONS = ["AGENTS.md", "CLAUDE.md", ".github/copilot-instructions.md", ".cursorrules"];
const instructions: CheckDefinition = {
  id: "agent-readiness.instructions",
  scope: "agent-readiness",
  title: "Agent instructions",
  requires: [],
  version: "1",
  availability: (c) => (c.snap.entries.size > 0 ? available() : inapplicable("EMPTY_REPOSITORY")),
  configuration: () => "",
  async run(c) {
    const present = INSTRUCTIONS.filter((f) => c.snap.entries.has(f));
    if (present.length === 0)
      return done([
        {
          ruleId: "agent-readiness/instructions-missing",
          severity: "low",
          title: "No agent instructions",
          explanation: `The commit has none of ${INSTRUCTIONS.join(", ")}, so an agent starts without the repository's rules.`,
          remediation: "Add an AGENTS.md with the build and test commands and the rules to keep.",
          subject: "instructions",
        },
      ]);
    const findings: RawFinding[] = [];
    // A path in backticks that names a directory of the commit but a file it does not have.
    for (const f of present)
      for (const [i, l] of (c.snap.text(f) ?? "").split("\n").entries())
        for (const m of l.matchAll(
          /`((?:[\w.-]+\/)+[\w.-]+\.(?:md|json|ts|js|sh|ya?ml|toml|py))`/g,
        )) {
          const p = m[1] as string;
          if (!safePath(p) || c.snap.has(p) || !c.snap.has(p.slice(0, p.lastIndexOf("/"))))
            continue;
          findings.push({
            ruleId: "agent-readiness/instruction-path-missing",
            severity: "medium",
            title: `Agent instructions name a missing file: ${p}`,
            explanation: `${f} sends an agent to ${p}, which the commit does not have.`,
            remediation: "Name the present file, or remove the reference.",
            path: f,
            line: i + 1,
            subject: p,
          });
        }
    return done(findings, { coverage: { checked: present.length, expected: present.length } });
  },
};

// ── Maintainability and performance: only what the repository configured ────────────────────

const maintainability: CheckDefinition = {
  id: "maintainability.indicators",
  scope: "maintainability",
  title: "Configured size and duplication indicators",
  requires: [`${AUDIT_CONFIG_FILE} (maintainability)`],
  version: "1",
  availability: (c) => (c.audit?.maintainability ? available() : inapplicable("NOT_CONFIGURED")),
  configuration: (c) => JSON.stringify(c.audit?.maintainability ?? null),
  async run(c) {
    const m = c.audit?.maintainability;
    if (!m) return none("not-checked", "NOT_CONFIGURED", "no indicator is configured");
    const files = c.snap.files.filter(
      (f) => SOURCE.test(f) && !VENDORED.test(f) && !m.exclude.some((g) => globMatch(f, g)),
    );
    const findings: RawFinding[] = [];
    if (m.maxFileLines !== undefined)
      for (const f of files) {
        const lines = (c.snap.text(f) ?? "").split("\n").length;
        if (lines > m.maxFileLines)
          findings.push({
            ruleId: "maintainability/long-file",
            severity: "low",
            title: `${f} has ${lines} lines`,
            explanation: `The repository's indicator is ${m.maxFileLines} lines. A long file is a hint to look, not a defect.`,
            remediation:
              "Split it where it has separate responsibilities, or leave it if it has one.",
            path: f,
            line: 1,
            subject: "lines",
            advisory: true,
          });
      }
    if (m.duplicateMinBytes !== undefined) {
      const bySha = new Map<string, string[]>();
      for (const f of files) {
        const e = c.snap.entries.get(f);
        if (e && e.size >= m.duplicateMinBytes) bySha.set(e.sha, [...(bySha.get(e.sha) ?? []), f]);
      }
      for (const same of bySha.values())
        if (same.length > 1)
          findings.push({
            ruleId: "maintainability/duplicate-file",
            severity: "low",
            title: `${same.length} identical source files`,
            explanation: `These files have the same content: ${same.slice(0, 5).join(", ")}${same.length > 5 ? " and more" : ""}.`,
            remediation: "Keep one and import it, if they are meant to change together.",
            path: same[0] as string,
            line: 1,
            subject: c.snap.entries.get(same[0] as string)?.sha ?? "",
            anywhere: true,
            advisory: true,
          });
    }
    return done(findings, { coverage: { checked: files.length, expected: files.length } });
  },
};

const performance: CheckDefinition = {
  id: "performance.budgets",
  scope: "performance",
  title: "Declared budgets against committed measurements",
  requires: [`${AUDIT_CONFIG_FILE} (performance.budgets)`],
  version: "1",
  availability: (c) => (c.audit?.performance ? available() : inapplicable("NO_BUDGET")),
  configuration: (c) => JSON.stringify(c.audit?.performance ?? null),
  async run(c) {
    const budgets = c.audit?.performance?.budgets ?? [];
    const findings: RawFinding[] = [];
    const missing: string[] = [];
    for (const b of budgets) {
      let value: unknown;
      try {
        value = JSON.parse(c.snap.text(b.file) ?? "");
        for (const key of b.pointer.slice(1).split("/")) {
          const k = key.replace(/~1/g, "/").replace(/~0/g, "~");
          value =
            value !== null && typeof value === "object" && Object.hasOwn(value, k)
              ? (value as Record<string, unknown>)[k]
              : undefined;
        }
      } catch {
        value = undefined;
      }
      if (typeof value !== "number" || !Number.isFinite(value)) {
        missing.push(b.id);
        continue;
      }
      if (value > b.max)
        findings.push({
          ruleId: "performance/budget-exceeded",
          severity: "medium",
          title: `${b.id}: ${value}${b.unit} is over the budget of ${b.max}${b.unit}`,
          explanation: `The committed measurement ${b.pointer} in ${b.file} exceeds the declared budget. The audit measured nothing itself.`,
          remediation: "Measure again to confirm, then reduce it or change the budget on purpose.",
          path: b.file,
          line: 1,
          subject: b.id,
        });
    }
    const out = done(findings, {
      coverage: { checked: budgets.length - missing.length, expected: budgets.length },
    });
    return missing.length > 0
      ? {
          ...out,
          state: "incomplete",
          reasonCode: "MEASUREMENT_MISSING",
          note: `no measurement for: ${missing.slice(0, 5).join(", ")}`,
        }
      : out;
  },
};

export const CHECKS: readonly CheckDefinition[] = [
  orientation,
  links,
  commands,
  decisions,
  // The whole tree is read before an analyzer may restrict the snapshot.
  securityTree,
  securityChange,
  policyCheck("architecture", "Architecture policy: boundaries, cycles, ownership"),
  policyCheck("hygiene", "Repository hygiene policy"),
  validationCommands,
  validationCi,
  validationTests,
  validationTdd,
  onboarding,
  instructions,
  maintainability,
  performance,
];

const USES_ENGINE = new Set([
  "security.tree",
  "security.change",
  "architecture.policy",
  "architecture.hygiene",
]);
/** The adapter's version, with its engine's: results of two engines are not compared. */
export const adapterVersion = (d: CheckDefinition, c: CheckContext): string =>
  USES_ENGINE.has(d.id) ? `${d.version}+validation-${c.engineVersion ?? "none"}` : d.version;
/** What else a stored result depends on: a security exception ends on a day. */
export const cacheDay = (d: CheckDefinition, c: CheckContext): string =>
  d.scope === "security" ? new Date(c.rt.now()).toISOString().slice(0, 10) : "";

export const configurationDigest = (d: CheckDefinition, c: CheckContext): string =>
  sha256Hex(`${d.id}\n${d.version}\n${d.configuration(c)}`);
