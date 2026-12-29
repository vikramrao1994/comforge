/**
 * Reads what `comforge verification check --json` wrote, from a file that somebody else has: for a person or an
 * agent that looks at evidence. Nothing is run and nothing is believed: what comes out says that the file
 * claims it, for which commit, and whether that is the one that was asked about.
 */
import { z } from "zod";
import {
  ENGINE,
  exitStatus,
  INPUT_SCHEMA,
  ReportSchema,
  SCOPES,
  type VerificationReport,
} from "./contracts.ts";
import { inputDigest, PROVED } from "./engine.ts";
import { MODEL_RUN_SCHEMA } from "./modelEngine.ts";
import { type ModelRun, modelClaims, readModelRun } from "./modelEvidence.ts";
import { GRAPH_SAYS, graphSays, QUESTIONS } from "./scopes.ts";

export const EVIDENCE_LIMITS = { bytes: 8 * 1024 * 1024, steps: 40, findings: 20 } as const;

/** What a file may not hold: characters that a terminal obeys, or that show text in another order. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
const UNPLAIN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const plain = (v: unknown): boolean =>
  typeof v === "string"
    ? !UNPLAIN.test(v)
    : v === null ||
      typeof v !== "object" ||
      Object.entries(v).every(([k, x]) => plain(k) && plain(x));

const File = z.object({
  schema: z.literal("comforge-verification-run/v1"),
  action: z.literal("check"),
  scope: z.enum([...SCOPES, "all"]),
  state: z.literal("completed"),
  head: z.string().regex(/^[0-9a-f]{40}$/),
  outcome: z.string(),
  results: z
    .array(
      z.object({
        scope: z.enum(SCOPES),
        says: z.string().max(500),
        report: ReportSchema.optional(),
        unsupported: z.array(z.string().max(2000)).max(64).nullish(),
        notCovered: z.array(z.string().max(200)).max(256).optional(),
        tolerated: z.array(z.string().max(200)).max(16).optional(),
      }),
    )
    .min(1)
    .max(32),
});

export interface EvidenceQuestion {
  readonly scope: string;
  readonly says: string;
  readonly model: string | null;
  /** What the file claims. `not-judged`: the question could not be put to the engine at all. */
  readonly claims: VerificationReport["outcome"] | "not-judged";
  readonly reason: string | null;
  readonly complete: boolean;
  readonly states: number;
  readonly bounds: VerificationReport["bounds"] | null;
  readonly notCovered: readonly string[];
  /** Incomplete facts that the policy let pass. */
  readonly tolerated: readonly string[];
  readonly gaps: readonly string[];
  readonly findings: readonly string[];
  readonly steps: readonly string[];
  /** There was more than is shown here. */
  readonly shortened: boolean;
  /** Of a model that a repository brings itself (0.2.0): its own bounds, engine, assumptions and guards. */
  readonly consumer?: ReturnType<typeof modelClaims>;
}
export type Evidence =
  | { readonly state: "unreadable"; readonly why: string }
  | {
      readonly state: "read";
      /** Always the same: a file is a claim. Whoever needs to know runs the check. */
      readonly standing: "claimed-by-the-file";
      readonly repository: string;
      readonly head: string;
      /** Null: no commit was named to compare it with. */
      readonly current: boolean | null;
      readonly engine: VerificationReport["engine"] | null;
      readonly questions: readonly EvidenceQuestion[];
      /** Models that the repository describes and that this run was not asked about (0.2.0). */
      readonly notAsked?: readonly string[];
    };

/** A model checker's report by its look, so that any other file is left alone. */
export const looksLikeEvidence = (text: string): boolean =>
  text.length <= EVIDENCE_LIMITS.bytes &&
  (text.includes('"comforge-verification-report/v1"') || text.includes(`"${MODEL_RUN_SCHEMA}"`));

/** A run over a repository's own models, in the same words as one over the built-in ones. */
function modelEvidence(run: ModelRun, expectHead?: string): Evidence {
  return {
    state: "read",
    standing: "claimed-by-the-file",
    repository: run.results[0]?.repository ?? "",
    head: run.head,
    current: expectHead === undefined ? null : expectHead === run.head,
    // There may be several; each question names its own.
    engine: null,
    notAsked: run.notAsked,
    questions: run.results.map((r) => {
      const steps = r.witness.slice(1).map((s) => s.action);
      return {
        scope: "consumer",
        says: r.model.says,
        model: r.model.id,
        claims: r.outcome,
        reason: r.reason,
        complete: r.complete,
        states: r.states,
        bounds: null,
        notCovered: [],
        tolerated: [],
        gaps: [],
        findings: r.property === null ? [] : [`${r.property} can happen`],
        steps: steps.slice(0, EVIDENCE_LIMITS.steps),
        shortened: steps.length > EVIDENCE_LIMITS.steps,
        consumer: modelClaims(r),
      };
    }),
  };
}

export function readEvidence(text: string, expectHead?: string): Evidence {
  if (Buffer.byteLength(text) > EVIDENCE_LIMITS.bytes)
    return { state: "unreadable", why: `it is over ${EVIDENCE_LIMITS.bytes} bytes` };
  let file: z.infer<typeof File>;
  try {
    const raw = JSON.parse(text);
    if (!plain(raw))
      return { state: "unreadable", why: "it holds characters that are not plain text" };
    if (raw?.schema === MODEL_RUN_SCHEMA) {
      const read = readModelRun(raw);
      return read.ok ? modelEvidence(read.run, expectHead) : { state: "unreadable", why: read.why };
    }
    file = File.parse(raw);
  } catch {
    return { state: "unreadable", why: "it does not have the form of a verification report" };
  }
  const reports = file.results.flatMap((r) => (r.report ? [r.report] : []));
  const [first] = reports;
  if (!first) return { state: "unreadable", why: "it has no answer, so it names no commit" };
  if (reports.some((r) => r.head !== file.head || r.repository !== first.repository))
    return { state: "unreadable", why: "its answers are about different commits or repositories" };
  if (reports.some((r) => r.engine.sha256 !== first.engine.sha256))
    return { state: "unreadable", why: "its answers are of different engines" };
  // What cannot be: a proof that did not see everything, or that has a way through beside it.
  const contradicts = (r: VerificationReport) => {
    const found = r.imports.length + r.circles.length + Math.max(0, r.witness.length - 1);
    if (r.weakened !== null) return true;
    if (r.outcome === "counterexample") return found === 0 && r.witness.length === 0;
    if (r.outcome !== "proved") return false;
    const nothing =
      r.relevant === 0 || r.states === 0 || r.relevant > Math.max(r.states, r.transitions);
    const beyond = r.model !== "graph-policy/v1" && r.states > r.limits.maxStates;
    const words = r.model === "graph-policy/v1" ? PROVED.graph : PROVED.model;
    const said =
      r.detail !== words || r.reason !== null || r.property !== null || r.witness.length > 0;
    const ran =
      r.engine.version === ENGINE.version &&
      r.engine.compiler === ENGINE.compiler &&
      r.engine.checker === ENGINE.checker &&
      r.engine.sha256 &&
      r.engine.containment;
    return !r.complete || found > 0 || r.gaps.length > 0 || nothing || beyond || said || !ran;
  };
  // Exactly the questions of its scope, in their own words and bounds, once each and in their order.
  const graphs = Object.keys(GRAPH_SAYS);
  const says = [graphs, ...graphs.map((g) => [g])].map(graphSays);
  const asked = (file.scope === "all" ? SCOPES : [file.scope]).flatMap((scope) =>
    QUESTIONS[scope].map((q) => ({ scope, ...q })),
  );
  const answers = (r: (typeof file.results)[number], q: (typeof asked)[number] | undefined) => {
    if (
      !q ||
      r.scope !== q.scope ||
      !(q.scope === "graph" ? says.includes(r.says) : r.says === q.says)
    )
      return false;
    if ((r.report === undefined) === !r.unsupported?.length) return false;
    if (!r.report) return q.scope === "graph";
    if (r.report.model !== q.model) return false;
    if (
      Object.entries(q.bounds).some(([k, v]) => r.report?.bounds[k as keyof typeof q.bounds] !== v)
    )
      return false;
    // A graph is not in the file, so its digest is taken as it is; what was let pass must be told.
    if (q.scope === "graph") return Boolean(r.notCovered && r.tolerated && r.report.policyDigest);
    const { repository, head, model, bounds, limits } = r.report;
    const input = { schema: INPUT_SCHEMA, repository, head, model, bounds, weaken: 0 } as const;
    return r.report.inputDigest === inputDigest(input, limits);
  };
  const unknown =
    file.results.length !== asked.length || file.results.some((r, i) => !answers(r, asked[i]));
  if (unknown) return { state: "unreadable", why: "it answers a question that is not asked" };
  const exit = exitStatus(file.results.map((r) => r.report ?? { outcome: "unsupported" as const }));
  if (file.outcome !== (exit === 0 ? "proved" : exit === 1 ? "counterexample" : "incomplete"))
    return { state: "unreadable", why: "its outcome is not the one of its answers" };
  if (reports.some(contradicts))
    return { state: "unreadable", why: "an answer contradicts its own evidence" };
  return {
    state: "read",
    standing: "claimed-by-the-file",
    repository: first.repository,
    head: file.head,
    current: expectHead === undefined ? null : expectHead === file.head,
    engine: first.engine,
    questions: file.results.map(
      ({ scope, says, report: r, unsupported, notCovered, tolerated }) => {
        const findings = [
          ...(r?.imports ?? []).map((i) => `${i.from} imports ${i.to}`),
          ...(r?.circles ?? []).map((c) => c.path.slice(0, EVIDENCE_LIMITS.findings).join(" -> ")),
        ];
        const steps = (r?.witness ?? []).slice(1).map((s) => s.action);
        return {
          scope,
          says,
          model: r?.model ?? null,
          claims: r?.outcome ?? "not-judged",
          reason: r?.reason ?? null,
          complete: r?.complete ?? false,
          states: r?.states ?? 0,
          bounds: r?.bounds ?? null,
          notCovered: [...(notCovered ?? [])],
          tolerated: [...(tolerated ?? [])],
          gaps: [...(r?.gaps ?? unsupported ?? [])].slice(0, EVIDENCE_LIMITS.findings),
          findings: findings.slice(0, EVIDENCE_LIMITS.findings),
          steps: steps.slice(0, EVIDENCE_LIMITS.steps),
          shortened:
            findings.length > EVIDENCE_LIMITS.findings || steps.length > EVIDENCE_LIMITS.steps,
        };
      },
    ),
  };
}
