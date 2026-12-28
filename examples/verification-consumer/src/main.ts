/**
 * Uses @comforge/verification without an engine: what is asked, and that nothing but an engine's
 * complete answer is ever a proof.
 */
import {
  compareReports,
  createEngine,
  exitStatus,
  generateCase,
  isCurrent,
  LimitsSchema,
  projectGraph,
  QUESTIONS,
} from "@comforge/verification";

const check = (ok: boolean, what: string): void => {
  if (!ok) throw new Error(`failed: ${what}`);
  console.log(`ok: ${what}`);
};

const engine = createEngine({ settingsFile: "/nonexistent/verification.json", checkout: null });
const limits = LimitsSchema.parse({ timeoutMs: 1000 });
const question = QUESTIONS.graph[0];
if (!question) throw new Error("no graph question");

const { graph, policy } = generateCase(232, 0);
const projection = projectGraph(graph, policy);
check(projection.ok, "a generated graph is one that the oracle covers");
if (!projection.ok) throw new Error("unreachable");

const report = await engine.verify(
  {
    schema: "comforge-verification-input/v1",
    repository: "acme/widgets",
    head: "a".repeat(40),
    model: question.model,
    bounds: question.bounds,
    weaken: 0,
    graph: projection.input,
  },
  limits,
);
check(report.outcome !== "proved" && !report.complete, "without an engine nothing is proved");
check(exitStatus([report]) === 4, "and the exit status says so");
check(
  compareReports({ outcome: "pass", findings: [] }, report).result === "not-comparable",
  "nor is it agreement with another engine",
);
check(
  !isCurrent(report, { head: "b".repeat(40), inputDigest: report.inputDigest, engineSha256: "" }),
  "a report about another commit is stale",
);
