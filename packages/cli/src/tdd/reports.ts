/**
 * Normalized test results from structured runner output: JUnit XML (Bun, Pytest), Vitest's JSON
 * reporter and `go test -json`. Pure, bounded parsing of output the CLI captured from a trusted
 * runner command; nothing here executes anything, and no failure text is kept (only its class).
 *
 * A test identity is `<file or package>::<suite > … > name>`, stable across runs of the same
 * test, so GREEN can require exactly the identities RED verified.
 */
import path from "node:path";
import type { RunnerKind } from "./policy.ts";

export type TestOutcome = "passed" | "failed" | "errored" | "skipped";
/** Why a test did not pass: an assertion, the code under test missing, or another error. */
export type FailureClass = "assertion" | "missing" | "error";

export interface TestCase {
  id: string;
  outcome: TestOutcome;
  failure?: FailureClass;
}

/** A test file or package that failed to load or build, so none of its tests executed. */
export interface SuiteFailure {
  where: string;
  failure: FailureClass;
}

export interface RunReport {
  structured: boolean;
  tests: TestCase[];
  /** Files or packages that did not load or build, each classified (never their text). */
  suiteFailures: SuiteFailure[];
  /** Problems with the run as a whole: malformed or missing output, limits exceeded. */
  problems: string[];
}

export const MAX_REPORT_BYTES = 32 * 1024 * 1024;
const MAX_TESTS = 50_000;

const MISSING =
  /\b(is not a function|is not defined|is not a constructor|Cannot find module|Cannot find package|has no exported member|does not provide an export named|Export named .* not found|not exported|has no attribute|ImportError|ModuleNotFoundError|NameError|undefined: )/;
const ASSERTION = /\b(AssertionError|assert(ion)?|expect(ed)?\b|toBe|toEqual|Expected|Received)/;

/** Classifies a failure from its type and (bounded) message; the text itself is not kept. */
export function classifyFailure(kind: "failure" | "error", text: string): FailureClass {
  const t = text.slice(0, 4000);
  if (MISSING.test(t)) return "missing";
  if (kind === "failure" && (ASSERTION.test(t) || t.trim() === "")) return "assertion";
  return "error";
}

const empty = (problem: string): RunReport => ({
  structured: false,
  tests: [],
  suiteFailures: [],
  problems: [problem],
});

/** Parses a runner's output into normalized results. `root` makes absolute file names relative. */
export function parseReport(
  kind: RunnerKind,
  input: { stdout: string; stderr?: string; report: string | null; root: string },
): RunReport {
  switch (kind) {
    case "go":
      return parseGoTestJson(input.stdout, input.root);
    case "vitest":
      return input.report === null
        ? empty("the runner wrote no report file")
        : parseVitestJson(input.report, input.root);
    case "bun":
      return parseBun(input.report, `${input.stdout}\n${input.stderr ?? ""}`, input.root);
    case "pytest":
      return input.report === null
        ? empty("the runner wrote no report file")
        : parseJUnit(input.report, input.root);
    default:
      return empty("a generic runner reports no structured results (reduced guarantees)");
  }
}

const relative = (file: string, root: string) => {
  const f = file.replace(/\\/g, "/");
  if (!path.isAbsolute(f)) return f.replace(/^\.\//, "");
  const r = path.relative(root, f).replace(/\\/g, "/");
  return r.startsWith("..") ? f : r;
};

// --- JUnit XML -------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
    e.startsWith("#x")
      ? String.fromCodePoint(Number.parseInt(e.slice(2), 16))
      : e.startsWith("#")
        ? String.fromCodePoint(Number.parseInt(e.slice(1), 10))
        : (ENTITIES[e] as string),
  );

function attributes(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g))
    out[m[1] as string] = decode(m[3] ?? m[4] ?? "");
  return out;
}

interface OpenCase {
  attrs: Record<string, string>;
  suites: { name: string; file?: string }[];
  outcome: TestOutcome;
  failure?: FailureClass;
  /** The failure element being read, with its text collected until it closes. */
  pending?: { kind: "failure" | "error"; text: string };
}

/**
 * A bounded JUnit reader: tags, attributes and the text of failure/error elements. CDATA,
 * comments, processing instructions and doctypes are skipped; anything it cannot read is a
 * problem, never a guess.
 */
export function parseJUnit(xml: string, root: string): RunReport {
  if (xml.length > MAX_REPORT_BYTES) return empty("the report exceeds the size limit");
  if (!/<testsuites?\b/.test(xml)) return empty("the report is not JUnit XML");
  const tests: TestCase[] = [];
  const problems: string[] = [];
  const suiteFailures: SuiteFailure[] = [];
  const suites: { name: string; file?: string }[] = [];
  let current: OpenCase | null = null;
  let suiteError: { kind: "failure" | "error"; text: string } | null = null;
  const tag =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][\s\S]*?>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of xml.matchAll(tag)) {
    const [, cdata, close, name, attrText, selfClose, text] = m;
    if (cdata !== undefined || text !== undefined) {
      const t = cdata ?? decode(text ?? "");
      if (current?.pending) current.pending.text += t;
      else if (suiteError && suiteError.text.length < 4000) suiteError.text += t;
      continue;
    }
    if (name === undefined) continue;
    const attrs = attributes(attrText ?? "");
    if (name === "testsuite") {
      if (close) suites.pop();
      else if (!selfClose) suites.push({ name: attrs.name ?? "", file: attrs.file });
      continue;
    }
    if (name === "testcase") {
      if (!close) {
        current = { attrs, suites: [...suites], outcome: "passed" };
        if (!selfClose) continue;
      }
      if (current) {
        if (tests.length >= MAX_TESTS) {
          problems.push("the report has too many tests");
          break;
        }
        tests.push(finishCase(current, root));
        current = null;
      }
      continue;
    }
    if (!current) {
      // A suite-level error (a file that did not load) has no test case.
      if (name === "error" || name === "failure") {
        const where = suites.at(-1)?.file ?? suites.at(-1)?.name ?? "";
        const head = `${attrs.type ?? ""} ${attrs.message ?? ""}`;
        if (!close && selfClose)
          suiteFailures.push({
            where: relative(where, root),
            failure: classifyFailure("error", head),
          });
        else if (!close) suiteError = { kind: "error", text: head };
        else if (suiteError) {
          suiteFailures.push({
            where: relative(where, root),
            failure: classifyFailure("error", suiteError.text),
          });
          suiteError = null;
        }
      }
      continue;
    }
    if (name === "skipped") current.outcome = "skipped";
    else if (name === "failure" || name === "error") {
      if (close && current.pending) {
        current.failure = classifyFailure(current.pending.kind, current.pending.text);
        current.pending = undefined;
      } else if (!close) {
        current.outcome = name === "error" ? "errored" : "failed";
        const head = `${attrs.type ?? ""} ${attrs.message ?? ""}`;
        if (selfClose) current.failure = classifyFailure(name, head);
        else current.pending = { kind: name, text: head };
      }
    }
  }
  if (current) problems.push("the report ends inside a test case");
  return { structured: true, tests, suiteFailures, problems };
}

/**
 * Bun's JUnit report leaves out a test file that failed to load (and is not written at all when
 * no file loaded), so its console output is read for those: each is a `<file>:` heading followed
 * by "Unhandled error between tests". The summary's error count must match what was found.
 */
export function parseBun(report: string | null, console: string, root: string): RunReport {
  const loadFailures: SuiteFailure[] = [];
  const block = /^(\S[^\n]*?):\n\n# Unhandled error between tests\n-+\n([\s\S]*?)\n-+\n/gm;
  for (const m of console.slice(0, MAX_REPORT_BYTES).matchAll(block))
    loadFailures.push({
      where: relative(m[1] as string, root),
      failure: classifyFailure("error", m[2] as string),
    });
  const errors = Number(/^\s*(\d+) errors?$/m.exec(console)?.[1] ?? 0);
  const ran = /^Ran \d+ tests? across \d+ files?/m.test(console);
  const problems: string[] = [];
  if (errors > loadFailures.length)
    problems.push(
      `${errors - loadFailures.length} unhandled error(s) could not be attributed to a test file`,
    );
  if (report === null) {
    // Only an all-files-failed-to-load run legitimately has no report.
    if (ran && loadFailures.length > 0 && !/^\s*[1-9]\d* pass$/m.test(console))
      return { structured: true, tests: [], suiteFailures: loadFailures, problems };
    return empty("the runner wrote no report file");
  }
  const parsed = parseJUnit(report, root);
  return {
    ...parsed,
    suiteFailures: [...parsed.suiteFailures, ...loadFailures],
    problems: [...parsed.problems, ...problems],
  };
}

function finishCase(c: OpenCase, root: string): TestCase {
  const fileSuite = c.suites.findIndex((s) => s.file);
  const file = c.attrs.file ?? c.suites[fileSuite]?.file;
  let id: string;
  if (file) {
    // Bun: the file is a suite; nested suites are describe blocks.
    const nested = c.suites.slice(fileSuite + 1).map((s) => s.name);
    id = `${relative(file, root)}::${[...nested, c.attrs.name ?? ""].join(" > ")}`;
  } else {
    // Pytest: the class name is the module (and class) path.
    id = `${c.attrs.classname ?? c.suites.at(-1)?.name ?? ""}::${c.attrs.name ?? ""}`;
  }
  const failure =
    c.pending !== undefined ? classifyFailure(c.pending.kind, c.pending.text) : c.failure;
  return {
    id,
    outcome: c.outcome,
    ...(c.outcome === "failed" || c.outcome === "errored"
      ? { failure: failure ?? (c.outcome === "failed" ? "assertion" : "error") }
      : {}),
  };
}

// --- Vitest (Jest-compatible) JSON ---------------------------------------------------------

interface VitestJson {
  testResults?: {
    name?: string;
    status?: string;
    message?: string;
    assertionResults?: {
      ancestorTitles?: string[];
      title?: string;
      status?: string;
      failureMessages?: string[];
    }[];
  }[];
}

export function parseVitestJson(text: string, root: string): RunReport {
  if (text.length > MAX_REPORT_BYTES) return empty("the report exceeds the size limit");
  let json: VitestJson;
  try {
    json = JSON.parse(text) as VitestJson;
  } catch {
    return empty("the report is not JSON");
  }
  if (!json || !Array.isArray(json.testResults))
    return empty("the report has no testResults (not Vitest JSON)");
  const tests: TestCase[] = [];
  const problems: string[] = [];
  const suiteFailures: SuiteFailure[] = [];
  for (const file of json.testResults) {
    const rel = relative(file.name ?? "", root);
    const cases = file.assertionResults ?? [];
    if (cases.length === 0 && file.status === "failed")
      suiteFailures.push({ where: rel, failure: classifyFailure("error", file.message ?? "") });
    for (const a of cases) {
      const id = `${rel}::${[...(a.ancestorTitles ?? []), a.title ?? ""].join(" > ")}`;
      const s = a.status ?? "";
      if (s === "passed") tests.push({ id, outcome: "passed" });
      else if (s === "failed")
        tests.push({
          id,
          outcome: "failed",
          failure: classifyFailure("failure", (a.failureMessages ?? []).join("\n")),
        });
      else tests.push({ id, outcome: "skipped" });
      if (tests.length >= MAX_TESTS) {
        problems.push("the report has too many tests");
        return { structured: true, tests, suiteFailures, problems };
      }
    }
  }
  return { structured: true, tests, suiteFailures, problems };
}

// --- go test -json -----------------------------------------------------------------------

export function parseGoTestJson(stdout: string, _root: string): RunReport {
  if (stdout.length > MAX_REPORT_BYTES) return empty("the output exceeds the size limit");
  const byId = new Map<string, TestCase & { output: string }>();
  const problems: string[] = [];
  const builds = new Map<string, string>();
  const suiteFailures: SuiteFailure[] = [];
  let events = 0;
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    let e: {
      Action?: string;
      Package?: string;
      Test?: string;
      Output?: string;
      ImportPath?: string;
    };
    try {
      e = JSON.parse(line);
    } catch {
      problems.push("a line of go test -json output is malformed");
      continue;
    }
    events++;
    if (!e.Test) {
      const pkg = (e.ImportPath ?? e.Package ?? "").split(" ")[0] as string;
      if (e.Action === "build-output") {
        const prev = builds.get(pkg) ?? "";
        if (prev.length < 4000) builds.set(pkg, prev + (e.Output ?? ""));
      } else if (e.Action === "build-fail")
        suiteFailures.push({
          where: pkg,
          failure: classifyFailure("error", builds.get(pkg) ?? ""),
        });
      else if (e.Action === "fail" && e.Package && !("FailedBuild" in e))
        problems.push(`package ${e.Package} failed`);
      continue;
    }
    const id = `${e.Package ?? ""}::${e.Test}`;
    let t = byId.get(id);
    if (!t) {
      t = { id, outcome: "skipped", output: "" };
      byId.set(id, t);
    }
    if (e.Action === "output" && t.output.length < 4000) t.output += e.Output ?? "";
    else if (e.Action === "pass") t.outcome = "passed";
    else if (e.Action === "skip") t.outcome = "skipped";
    else if (e.Action === "fail") {
      const panicked = /\bpanic: /.test(t.output);
      t.outcome = panicked ? "errored" : "failed";
      // Go reports a failed check as plain text (t.Errorf, t.Fatal); a test that compiled and
      // failed without panicking failed an assertion. Missing code does not compile in Go.
      t.failure = panicked ? classifyFailure("error", t.output) : "assertion";
    }
    if (byId.size > MAX_TESTS) {
      problems.push("the output has too many tests");
      break;
    }
  }
  if (events === 0) return empty("no go test -json events (was -json passed?)");
  // A package failing only because its tests failed is not a separate problem.
  const failingPackages = new Set(
    [...byId.values()].filter((t) => t.outcome !== "passed").map((t) => t.id.split("::")[0]),
  );
  // A test with subtests is judged by its subtests (the leaves): its own result only repeats them.
  const ids = [...byId.keys()];
  const leaves = [...byId.values()].filter((t) => !ids.some((o) => o.startsWith(`${t.id}/`)));
  const tests = leaves.map(({ output: _o, ...t }) =>
    t.outcome === "failed" || t.outcome === "errored" ? t : { id: t.id, outcome: t.outcome },
  );
  return {
    structured: true,
    tests,
    suiteFailures,
    problems: problems.filter((p) => {
      const pkg = /^package (\S+) failed$/.exec(p)?.[1];
      return !(pkg && failingPackages.has(pkg));
    }),
  };
}
