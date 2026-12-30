/**
 * Asks an engine of the owner about the models of a repository: each as it is, then once without each of
 * its guards. A model is only called proved when every state was seen, something was allowed and something
 * refused in it, and the loss of every guard was found for the reason that the description gives.
 *
 * The protocol, one JSON object each way over stdin and stdout:
 *
 *   asked     { protocol: 1, id, model, weaken, max_states }
 *   answered  { protocol: 1, engine, id, model, outcome, reason, property, guards, states, transitions,
 *               depth, allowed, refused, witness: [{ action, state }] }
 *
 * `weaken` is 0 or the number of the guard to leave out, as `guards` lists them. A state is its own JSON as
 * text, so that every model speaks the same protocol. `property` may end in `custom:<invariant>`.
 */
import { availableParallelism } from "node:os";
import { canonicalJson } from "@comforge/core";
import { z } from "zod";
import { CONTAINMENTS, type Containment, containment } from "./containment.ts";
import { type Limits, LimitsSchema, OUTCOMES, REASONS, WitnessStepSchema } from "./contracts.ts";
import { sha256 } from "./engine.ts";
import {
  chooseEngine,
  type ModelDescriptor,
  type ModelPack,
  ModelSchema,
  modelDigest,
  REDUNDANT,
  readSources,
  sourceDigest,
} from "./models.ts";
import { type Run, runEngine } from "./process.ts";
import { enginesPath, type Registration, readEngines } from "./settings.ts";
import { allPlain, Count, firstIssue, Line, Name } from "./wire.ts";

export const MODEL_PROTOCOL = 1;
export const MODEL_REPORT_SCHEMA = "comforge-model-report/v1";
export const MODEL_RUN_SCHEMA = "comforge-model-run/v1";

/** Why a model is not proved, beyond the reasons that the built-in models have. */
export const MODEL_REASONS = [
  ...REASONS,
  "engine-stale",
  "not-permitted",
  "not-contained",
  "guard-mismatch",
  "guard-not-noticed",
  "guard-unresolved",
  "no-verdict",
] as const;
export type ModelReason = (typeof MODEL_REASONS)[number];

/** Which reasons go with an outcome that is neither a proof nor a counterexample. */
export const MODEL_REASONS_OF: Readonly<Record<string, readonly ModelReason[]>> = {
  inconclusive: [
    "state-limit",
    "timeout",
    "memory-limit",
    "output-limit",
    "input-limit",
    "cancelled",
    "empty-subject",
    "no-verdict",
    "guard-not-noticed",
    "guard-unresolved",
  ],
  unsupported: ["unsupported-semantics", "not-contained"],
  error: [
    "engine-missing",
    "engine-stale",
    "not-permitted",
    "engine-changed",
    "engine-crashed",
    "engine-incompatible",
    "malformed-reply",
    "identity-mismatch",
    "guard-mismatch",
  ],
};

/** All that a proof of a model says of itself. */
export const MODEL_PROVED =
  "the invariants hold in every state of the model within its bounds, and the loss of each guard has the effect that is declared";

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Commit = z.string().regex(/^[0-9a-f]{40}$/);

export const GuardResultSchema = z
  .object({
    name: Name,
    /** The invariant that must break without it, or `redundant`. */
    expected: Name,
    outcome: z.enum(OUTCOMES),
    reason: z.enum(MODEL_REASONS).nullable(),
    /** The invariant that broke. */
    property: Name.nullable(),
    states: Count,
    transitions: Count,
    /** How long the shortest way to it is. */
    steps: Count,
    /** Whether the engine found what was expected, for the reason that was expected. */
    ok: z.boolean(),
  })
  .strict();
export type GuardResult = z.infer<typeof GuardResultSchema>;

export const ModelReportSchema = z
  .object({
    schema: z.literal(MODEL_REPORT_SCHEMA),
    outcome: z.enum(OUTCOMES),
    reason: z.enum(MODEL_REASONS).nullable(),
    detail: z.string().max(2000),
    repository: z.string().min(1).max(256),
    head: Commit,
    namespace: Name,
    /** The model with all that is claimed of it, as the repository describes it. */
    model: ModelSchema,
    modelDigest: Sha256,
    /** Digest of everything that was asked: model, commit, sources, engine version and limits. */
    inputDigest: Sha256,
    /** Digest of the sources that the engine was built from, by the owner's word; null when unknown. */
    sourceDigest: Sha256.nullable(),
    engine: z
      .object({
        id: Name,
        version: z.string().max(64),
        protocol: z.literal(MODEL_PROTOCOL),
        sha256: Sha256.nullable(),
        compiler: z.string().max(120).nullable(),
        /** What the system denied the engine while it ran; null when it did not run. */
        containment: z.enum(CONTAINMENTS).nullable(),
      })
      .strict(),
    limits: LimitsSchema,
    /** Whether every state of the model as it is was seen. */
    complete: z.boolean(),
    states: Count,
    transitions: Count,
    depth: Count,
    /** States in which what the model is about was allowed, and in which it was refused. */
    allowed: Count,
    refused: Count,
    property: Name.nullable(),
    witness: z.array(WitnessStepSchema).max(10_000),
    /** Empty when the model as it is was not proved: then its guards were not asked about. */
    guards: z.array(GuardResultSchema).max(64),
    /** Of the computer that ran it, not of the answer: two runs differ here. */
    resources: z
      .object({
        elapsedMs: Count,
        /** With all its guards. */
        totalMs: Count,
        /** Of one engine process; null when each ended before its memory was looked at. */
        peakMiB: Count.nullable(),
      })
      .strict(),
  })
  .strict();
export type ModelReport = z.infer<typeof ModelReportSchema>;

const Reply = z
  .object({
    protocol: z.literal(MODEL_PROTOCOL),
    engine: z.string().max(64),
    id: z.string().max(64),
    model: Line,
    outcome: z.enum(OUTCOMES),
    reason: Line,
    property: Line,
    guards: z.array(Name).max(64),
    states: Count,
    transitions: Count,
    depth: Count,
    allowed: Count,
    refused: Count,
    witness: z
      .array(z.object({ action: Line.max(300), state: z.string().max(65_536) }).strict())
      .max(10_000),
  })
  .strict();
type Reply = z.infer<typeof Reply>;

/** Digest of a question about a model: the same digest is the same model, commit, sources and limits. */
export const modelInputDigest = (q: {
  readonly repository: string;
  readonly head: string;
  readonly namespace: string;
  readonly model: ModelDescriptor;
  readonly engine: { readonly id: string; readonly version: string };
  readonly sourceDigest: string | null;
  readonly limits: Limits;
}): string =>
  sha256(
    canonicalJson({
      protocol: MODEL_PROTOCOL,
      repository: q.repository,
      head: q.head,
      namespace: q.namespace,
      model: modelDigest(q.model),
      engine: { id: q.engine.id, version: q.engine.version },
      source: q.sourceDigest,
      limits: q.limits,
    }),
  );

export interface ModelEngineOptions {
  /** The repository that is judged: it may hold neither the owner's file nor an engine. */
  readonly checkout: string;
  /** The owner's file; for an embedder and tests. */
  readonly enginesFile?: string;
  /** `none` runs without the system's containment, where the owner lets the engine do so. */
  readonly containment?: "none";
  /** For tests: runs instead of a process. */
  readonly run?: (input: string, limits: Limits, signal?: AbortSignal) => Promise<Run>;
}
export interface ModelQuestion {
  readonly repository: string;
  /**
   * The commit that the report will name. It is taken as given: whoever asks makes sure that the description
   * and the engine's sources in the checkout are those of this commit, as `comforge verification` does.
   */
  readonly head: string;
  readonly pack: ModelPack;
  /** The id of one of the pack's models. */
  readonly model: string;
}
export type PackStatus = {
  readonly namespace: string;
  readonly engine: string;
  readonly source: string | null;
} & (
  | { readonly state: "registered"; readonly sha256: string; readonly compiler: string }
  | { readonly state: "unavailable"; readonly reason: ModelReason; readonly detail: string }
);
export interface ModelEngine {
  /** Which engine the owner has for a pack. Nothing is started. */
  inspect(pack: ModelPack): PackStatus;
  verify(question: ModelQuestion, limits: Limits, signal?: AbortSignal): Promise<ModelReport>;
}

type Found =
  | { readonly ok: true; readonly engine: Registration; readonly source: string }
  | {
      readonly ok: false;
      readonly source: string | null;
      readonly reason: ModelReason;
      readonly detail: string;
    };

/** What one run of the engine said, after it was held against what it was asked. */
interface Verdict {
  outcome: Reply["outcome"];
  reason: ModelReason | null;
  detail: string;
  property: string | null;
  reply: Reply | null;
  witness: ModelReport["witness"];
}

/** Guards that are asked about at one time: more would only wait for a processor, and hold memory. */
const AT_ONCE = Math.max(1, Math.min(8, availableParallelism()));
const BOUNDED: readonly string[] = [
  "timeout",
  "memory-limit",
  "output-limit",
  "input-limit",
  "cancelled",
];

export function createModelEngine(options: ModelEngineOptions): ModelEngine {
  const how = (): Containment => options.containment ?? (options.run ? "none" : containment());

  const find = (pack: ModelPack): Found => {
    let source: string;
    try {
      const { main, source: folder } = pack.engine;
      source = sourceDigest(main, readSources(options.checkout, folder));
    } catch (error) {
      const detail = `the sources of ${pack.engine.id} cannot be read: ${(error as Error).message}`;
      return { ok: false, source: null, reason: "engine-stale", detail };
    }
    const file = options.enginesFile ?? enginesPath();
    if (file === null)
      return {
        ok: false,
        source,
        reason: "engine-missing",
        detail: "the system does not say where this user's home folder is",
      };
    const read = readEngines(file, options.checkout);
    if (read.state === "refused")
      return { ok: false, source, reason: "engine-missing", detail: read.detail };
    const engines = read.state === "read" ? read.engines : [];
    const chosen = chooseEngine(engines, pack, source);
    if (!chosen.ok && read.state === "none")
      return { ...chosen, detail: `${chosen.detail}: ${file} does not exist`, source };
    return { ...chosen, source };
  };

  return {
    inspect(pack) {
      const found = find(pack);
      const about = { namespace: pack.namespace, engine: pack.engine.id, source: found.source };
      return found.ok
        ? {
            ...about,
            state: "registered",
            sha256: found.engine.sha256,
            compiler: found.engine.compiler,
          }
        : { ...about, state: "unavailable", reason: found.reason, detail: found.detail };
    },

    async verify({ repository, head, pack, model: id }, rawLimits, signal) {
      const began = performance.now();
      const limits = LimitsSchema.parse(rawLimits);
      const model = pack.models.find((m) => m.id === id);
      if (!model) throw new Error(`the pack ${pack.namespace} has no model ${id}`);
      const found = find(pack);
      const about = {
        repository,
        head,
        namespace: pack.namespace,
        model,
        sourceDigest: found.source,
        limits,
      };
      const inputDigest = modelInputDigest({ ...about, engine: pack.engine });
      let ran: Containment | null = null;
      let peakMiB: number | null = null;
      const report = (
        v: Verdict,
        guards: GuardResult[] = [],
        elapsedMs = 0,
        complete = false,
      ): ModelReport => {
        const it: ModelReport = {
          schema: MODEL_REPORT_SCHEMA,
          outcome: v.outcome,
          reason: v.reason,
          detail: v.detail.slice(0, 2000),
          ...about,
          modelDigest: modelDigest(model),
          inputDigest,
          engine: {
            id: pack.engine.id,
            version: pack.engine.version,
            protocol: MODEL_PROTOCOL,
            sha256: found.ok ? found.engine.sha256 : null,
            compiler: found.ok ? found.engine.compiler : null,
            containment: ran,
          },
          complete,
          states: v.reply?.states ?? 0,
          transitions: v.reply?.transitions ?? 0,
          depth: v.reply?.depth ?? 0,
          allowed: v.reply?.allowed ?? 0,
          refused: v.reply?.refused ?? 0,
          property: v.property,
          witness: v.witness,
          guards,
          resources: {
            elapsedMs: Math.round(elapsedMs),
            totalMs: Math.round(performance.now() - began),
            peakMiB: peakMiB === null ? null : Math.ceil(peakMiB),
          },
        };
        return ModelReportSchema.parse(it);
      };
      if (!found.ok) return report(failed("error", found.reason, found.detail));
      const { engine } = found;
      const contain = engine.containment === "none" ? "none" : how();
      if (contain === "none" && engine.containment === "required")
        return report(
          failed(
            "unsupported",
            "not-contained",
            "the owner requires containment, and this system has no way that works; the engine was not started",
          ),
        );

      const ask = async (weaken: number): Promise<{ verdict: Verdict; elapsedMs: number }> => {
        // Given back in the answer, so that an answer to another question, or about another guard, is not
        // taken for this one's.
        const asked = sha256(`${inputDigest} ${weaken}`);
        const input = JSON.stringify({
          protocol: MODEL_PROTOCOL,
          id: asked,
          model: model.id,
          weaken,
          max_states: limits.maxStates,
        });
        const run = await (options.run
          ? options.run(input, limits, signal)
          : runEngine(engine, input, limits, signal, contain));
        if (run.started !== false) ran = contain;
        if (run.peakMiB) peakMiB = Math.max(peakMiB ?? 0, run.peakMiB);
        const verdict = run.stopped
          ? failed(
              BOUNDED.includes(run.stopped) ? "inconclusive" : "error",
              run.stopped,
              run.stopped === "engine-crashed" && contain !== "none"
                ? `${run.detail}; ${contain} lets it use the C library and nothing else, which a script, or a program of another runtime, may need to start`
                : run.detail,
            )
          : judge(run.stdout, asked, pack, model, limits);
        return { verdict, elapsedMs: run.elapsedMs ?? 0 };
      };

      const { verdict: base, elapsedMs } = await ask(0);
      if (base.outcome !== "proved" || !base.reply) return report(base, [], elapsedMs);

      const names = base.reply.guards;
      const guards: GuardResult[] = [];
      let next = 0;
      const worker = async () => {
        while (next < names.length) {
          const i = next++;
          const name = names[i] as string;
          const { verdict } = await ask(i + 1);
          const same = verdict.reply === null || verdict.reply.guards.join() === names.join();
          const v = same
            ? verdict
            : failed("error", "guard-mismatch", "the engine lists other guards than before");
          const expected = model.guards[name] as string;
          guards[i] = {
            name,
            expected,
            outcome: v.outcome,
            reason: v.reason,
            property: v.property,
            states: v.reply?.states ?? 0,
            transitions: v.reply?.transitions ?? 0,
            steps: Math.max(0, v.witness.length - 1),
            ok: guardHolds(expected, v),
          };
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, names.length) }, worker));

      const about2 = (gs: GuardResult[]) =>
        gs.map((g) => (g.reason ? `${g.name} (${g.reason})` : g.name)).join(", ");
      const missed = guards.filter((g) => !g.ok && contradicts(g));
      const open = guards.filter((g) => !g.ok && !contradicts(g));
      const said: Verdict =
        missed.length > 0
          ? {
              ...base,
              outcome: "inconclusive",
              reason: "guard-not-noticed",
              detail: `the loss of these guards does not have the effect that is declared: ${about2(missed)}`,
            }
          : open.length > 0
            ? {
                ...base,
                outcome: "inconclusive",
                reason: "guard-unresolved",
                detail: `it was not found out what the loss of these guards does: ${about2(open)}`,
              }
            : base;
      return report(said, guards, elapsedMs, true);
    },
  };
}

const failed = (outcome: Reply["outcome"], reason: ModelReason, detail: string): Verdict => ({
  outcome,
  reason,
  detail,
  property: null,
  reply: null,
  witness: [],
});

/** A counterexample about something else shows nothing about this guard. */
export const guardHolds = (
  expected: string,
  found: { readonly outcome: string; readonly property: string | null },
): boolean =>
  expected === REDUNDANT
    ? found.outcome === "proved"
    : found.outcome === "counterexample" && found.property === expected;
/** Whether the engine answered, and not what the description says. */
export const contradicts = (g: Pick<GuardResult, "outcome">): boolean =>
  g.outcome === "proved" || g.outcome === "counterexample";

/** The answer, held against what was asked: nothing here can turn a doubt into a proof. */
function judge(
  stdout: string,
  asked: string,
  pack: ModelPack,
  model: ModelDescriptor,
  limits: Limits,
): Verdict {
  const malformed = (detail: string) => failed("error", "malformed-reply", detail);
  let reply: Reply;
  let witness: ModelReport["witness"];
  try {
    reply = Reply.parse(JSON.parse(stdout));
    witness = reply.witness.map((s) =>
      WitnessStepSchema.parse({ action: s.action, state: JSON.parse(s.state) }),
    );
    if (!allPlain(witness)) throw new Error("witness: a state holds a control character");
  } catch (error) {
    return malformed(`the engine's answer does not follow the protocol: ${firstIssue(error)}`);
  }
  if (reply.engine !== pack.engine.version)
    return failed(
      "error",
      "engine-incompatible",
      `the engine is version ${JSON.stringify(reply.engine)}, and the description names ${pack.engine.version}`,
    );
  if (reply.id !== asked || reply.model !== model.id)
    return failed("error", "identity-mismatch", "the engine answered another question");
  const said = (outcome: Reply["outcome"], reason: ModelReason | null, detail: string) => ({
    outcome,
    reason,
    detail,
    property: null,
    reply,
    witness: [],
  });
  if (reply.outcome === "error") return said("error", "malformed-reply", reply.reason);
  if (reply.outcome === "unsupported")
    return said("unsupported", "unsupported-semantics", reply.reason);
  // What is claimed of a model and what is in it must be the same guards.
  const declared = Object.keys(model.guards);
  const differ = [
    ...declared.filter((g) => !reply.guards.includes(g)).map((g) => `${g} is not in the engine`),
    ...reply.guards.filter((g) => !declared.includes(g)).map((g) => `${g} is not described`),
  ];
  if (differ.length > 0 || new Set(reply.guards).size !== reply.guards.length)
    return failed("error", "guard-mismatch", differ.join("; ") || "a guard is there twice");
  if (reply.depth > reply.states) return malformed("it went deeper than it has states");
  const property = reply.property === "" ? null : (reply.property.split("custom:").at(-1) ?? "");
  if (reply.outcome === "counterexample") {
    const seen = reply.states > 0 && reply.states <= limits.maxStates;
    if (witness.length === 0 || witness.length > reply.states || property === null || !seen)
      return malformed("the answer's verdict and its evidence disagree");
    if (!model.invariants.includes(property))
      return malformed("it breaks an invariant that the description does not have");
    return { outcome: "counterexample", reason: null, detail: "", property, reply, witness };
  }
  if (property !== null || witness.length > 0)
    return malformed("the answer's verdict and its evidence disagree");
  if (reply.states > limits.maxStates)
    return said("inconclusive", "state-limit", "it saw more states than it was allowed to");
  if (reply.outcome === "inconclusive")
    return said(
      "inconclusive",
      reply.states >= limits.maxStates
        ? "state-limit"
        : reply.allowed === 0 || reply.refused === 0
          ? "empty-subject"
          : "no-verdict",
      reply.reason,
    );
  if (reply.reason !== "" || reply.allowed > reply.states || reply.refused > reply.states)
    return malformed("the answer's verdict and its evidence disagree");
  if (reply.allowed === 0 || reply.refused === 0)
    return said(
      "inconclusive",
      "empty-subject",
      "nothing was allowed, or nothing was refused, so a proof would say nothing",
    );
  return said("proved", null, MODEL_PROVED);
}

/**
 * 0: every model proved with every guard as declared. 1: a counterexample, or a guard whose loss does not
 * do what is declared. 4: anything less.
 */
export function modelExitStatus(
  reports: readonly Pick<ModelReport, "outcome" | "reason">[],
): 0 | 1 | 4 {
  if (reports.some((r) => r.outcome === "counterexample" || r.reason === "guard-not-noticed"))
    return 1;
  return reports.length > 0 && reports.every((r) => r.outcome === "proved") ? 0 : 4;
}
export const modelRunOutcome = (
  reports: readonly Pick<ModelReport, "outcome" | "reason">[],
): "proved" | "counterexample" | "disagreement" | "incomplete" => {
  if (reports.some((r) => r.outcome === "counterexample")) return "counterexample";
  const exit = modelExitStatus(reports);
  return exit === 1 ? "disagreement" : exit === 0 ? "proved" : "incomplete";
};

/** What two reports about one model say differently. Time, memory and the program's bytes may differ. */
export function compareModelReports(a: ModelReport, b: ModelReport): string[] {
  const facts = (r: ModelReport): Record<string, unknown> => ({
    model: r.modelDigest,
    outcome: r.outcome,
    reason: r.reason,
    complete: r.complete,
    states: r.states,
    transitions: r.transitions,
    depth: r.depth,
    allowed: r.allowed,
    refused: r.refused,
    property: r.property,
    witness: r.witness,
    ...Object.fromEntries(r.guards.map((g) => [`guard ${g.name}`, g])),
  });
  const [x, y] = [facts(a), facts(b)];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(
    (k) => canonicalJson(x[k] ?? null) !== canonicalJson(y[k] ?? null),
  );
}
