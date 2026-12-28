/**
 * Reads what `comforge verification check --json` wrote, from a file that somebody else has: for a person or an
 * agent that looks at evidence. Nothing is run and nothing is believed: what comes out says that the file
 * claims it, for which commit, and whether that is the one that was asked about.
 */
import { z } from "zod";
import { ReportSchema, SCOPES, type VerificationReport } from "./contracts.ts";

export const EVIDENCE_LIMITS = { bytes: 8 * 1024 * 1024, steps: 40, findings: 20 } as const;

const File = z.object({
  action: z.literal("check"),
  results: z
    .array(
      z.object({
        scope: z.enum(SCOPES),
        says: z.string().max(500),
        report: ReportSchema.optional(),
        unsupported: z.array(z.string().max(2000)).max(64).nullish(),
        notCovered: z.array(z.string().max(200)).max(256).optional(),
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
  readonly notCovered: readonly string[];
  readonly gaps: readonly string[];
  readonly findings: readonly string[];
  readonly steps: readonly string[];
  /** There was more than is shown here. */
  readonly shortened: boolean;
}
export type Evidence =
  | { readonly state: "unreadable"; readonly why: string }
  | {
      readonly state: "read";
      /** Always the same: a file is a claim. Whoever needs to know runs the check. */
      readonly standing: "claimed-by-the-file";
      readonly head: string;
      /** Null: no commit was named to compare it with. */
      readonly current: boolean | null;
      readonly engine: VerificationReport["engine"] | null;
      readonly questions: readonly EvidenceQuestion[];
    };

/** A model checker's report by its look, so that any other file is left alone. */
export const looksLikeEvidence = (text: string): boolean =>
  text.length <= EVIDENCE_LIMITS.bytes && text.includes('"comforge-verification-report/v1"');

export function readEvidence(text: string, expectHead?: string): Evidence {
  if (Buffer.byteLength(text) > EVIDENCE_LIMITS.bytes)
    return { state: "unreadable", why: `it is over ${EVIDENCE_LIMITS.bytes} bytes` };
  let file: z.infer<typeof File>;
  try {
    file = File.parse(JSON.parse(text));
  } catch {
    return { state: "unreadable", why: "it does not have the form of a verification report" };
  }
  const reports = file.results.flatMap((r) => (r.report ? [r.report] : []));
  const [first] = reports;
  if (!first) return { state: "unreadable", why: "it has no answer, so it names no commit" };
  if (reports.some((r) => r.head !== first.head || r.repository !== first.repository))
    return { state: "unreadable", why: "its answers are about different commits" };
  if (reports.some((r) => r.engine.sha256 !== first.engine.sha256))
    return { state: "unreadable", why: "its answers are of different engines" };
  // What cannot be: a proof that did not see everything, or that has a way through beside it.
  const contradicts = (r: VerificationReport) => {
    const found = r.imports.length + r.circles.length + Math.max(0, r.witness.length - 1);
    if (r.outcome === "proved")
      return !r.complete || found > 0 || r.weakened !== null || r.gaps.length > 0;
    return r.outcome === "counterexample" && found === 0;
  };
  if (reports.some(contradicts))
    return { state: "unreadable", why: "an answer contradicts its own evidence" };
  return {
    state: "read",
    standing: "claimed-by-the-file",
    head: first.head,
    current: expectHead === undefined ? null : expectHead === first.head,
    engine: first.engine,
    questions: file.results.map(({ scope, says, report: r, unsupported, notCovered }) => {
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
        notCovered: [...(notCovered ?? [])],
        gaps: [...(r?.gaps ?? unsupported ?? [])].slice(0, EVIDENCE_LIMITS.findings),
        findings: findings.slice(0, EVIDENCE_LIMITS.findings),
        steps: steps.slice(0, EVIDENCE_LIMITS.steps),
        shortened:
          findings.length > EVIDENCE_LIMITS.findings || steps.length > EVIDENCE_LIMITS.steps,
      };
    }),
  };
}
