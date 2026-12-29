/** The engine behind the contract: what it is asked, and what of its answer is believed. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalJson } from "@comforge/core";
import { z } from "zod";
import { type Containment, containment } from "./containment.ts";
import {
  ENGINE,
  type EngineStatus,
  InputSchema,
  type Limits,
  LimitsSchema,
  type Outcome,
  PLATFORMS,
  PROTOCOL,
  REPORT_SCHEMA,
  type Reason,
  ReportSchema,
  type VerificationEngine,
  type VerificationInput,
  type VerificationReport,
} from "./contracts.ts";
import { type Run, runEngine } from "./process.ts";
import { readSettings, type Settings, settingsPath } from "./settings.ts";

export const sha256 = (text: string | Uint8Array): string =>
  createHash("sha256").update(text).digest("hex");

/** A long list by its digest, a piece at a time: its text is never whole in memory. */
function listDigest(list: readonly (string | number)[]): string {
  const hash = createHash("sha256");
  for (let i = 0; i < list.length; i += 4096)
    hash.update(`${JSON.stringify(list.slice(i, i + 4096))}\n`);
  return hash.digest("hex");
}

/** Identifies a question: the same digest is the same facts, model, bounds and limits. */
export const inputDigest = (input: VerificationInput, limits: Limits): string => {
  const { graph, ...rest } = input;
  const lists = graph && { files: listDigest(graph.files), edges: listDigest(graph.edges) };
  return sha256(
    canonicalJson({
      input: { ...rest, ...(graph && { graph: { ...graph, ...lists } }) },
      limits,
      protocol: PROTOCOL,
    }),
  );
};

/**
 * What a stored result may be reused for: only the same question asked of the same engine. A cache
 * keyed by less would show an old proof for a new head.
 */
export const cacheKey = (input: VerificationInput, limits: Limits, engineSha256: string): string =>
  sha256(canonicalJson({ question: inputDigest(input, limits), engine: engineSha256 }));

/** All that a proof says of itself, so that a reader can tell other words from it. */
export const PROVED = {
  graph: "no rule in scope is broken by the facts that were given",
  model: "the property holds in every state of the model within these bounds",
} as const;

const Count = z.number().int().min(0);
/** A program's own names; anything else in a reply is refused before it is shown. */
const Text = z
  .string()
  .max(4096)
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
  .regex(/^[^\u0000-\u0008\u000b-\u001f\u007f]*$/);
const Reply = z
  .object({
    protocol: z.literal(PROTOCOL),
    engine: z.string().max(64),
    id: z.string().max(64),
    model: Text,
    outcome: z.enum(["proved", "counterexample", "inconclusive", "unsupported", "error"]),
    reason: Text,
    property: Text,
    guards: z.array(Text).max(64),
    states: Count,
    transitions: Count,
    depth: Count,
    relevant: Count,
    witness: z
      .array(
        z
          .object({
            action: Text,
            policy: z.record(z.string(), z.unknown()).nullable(),
            dispatcher: z.record(z.string(), z.unknown()).nullable(),
          })
          .strict(),
      )
      .max(10_000),
    graph: z
      .object({
        imports: z.array(
          z.object({ from: Text, to: Text, from_domain: Text, to_domain: Text }).strict(),
        ),
        circles: z.array(z.object({ files: z.array(Text), path: z.array(Text) }).strict()),
        gaps: z.array(Text),
        files: Count,
        edges: Count,
        judged_edges: Count,
        broken: z.boolean(),
      })
      .strict()
      .nullable(),
  })
  .strict();
type Reply = z.infer<typeof Reply>;

export interface EngineOptions {
  /** The owner's settings file. */
  readonly settingsFile?: string;
  /** The repository that is judged: it may hold neither the settings nor the engine. */
  readonly checkout: string | null;
  readonly platform?: string;
  /** `none` runs it without the system's containment, and every report says so. Left out: what works here. */
  readonly containment?: "none";
  /** For tests: runs instead of a process. */
  readonly run?: (input: string, limits: Limits, signal?: AbortSignal) => Promise<Run>;
}

const PROBE: VerificationInput = {
  schema: "comforge-verification-input/v1",
  repository: "probe",
  head: "0".repeat(40),
  model: "policy-relaxation/v1",
  bounds: { candidates: 1, jobs: 1, workers: 1, attempts: 1, concurrent: 1 },
  weaken: 0,
};

const request = (input: VerificationInput, limits: Limits): string =>
  JSON.stringify({
    protocol: PROTOCOL,
    // Given back in the answer, so that an answer to another question is not taken for this one's.
    id: inputDigest(input, limits),
    model: input.model,
    weaken: input.weaken,
    bounds: { max_states: limits.maxStates, ...input.bounds },
    ...(input.graph && { graph: input.graph }),
  });

export function createEngine(options: EngineOptions): VerificationEngine {
  const platform = options.platform ?? `${process.platform}-${process.arch}`;
  const file = options.settingsFile ?? settingsPath();
  const how = (): Containment => options.containment ?? (options.run ? "none" : containment());
  const configured = (): Settings | EngineStatus => {
    const status = (state: EngineStatus["state"], detail: string): EngineStatus => ({
      state,
      detail,
      platform,
      path: null,
      sha256: null,
      version: null,
      containment: null,
    });
    if (!(PLATFORMS as readonly string[]).includes(platform))
      return status("unsupported", `there is no engine for ${platform}`);
    if (file === null)
      return status("missing", "the system does not say where this user's home folder is");
    const read = readSettings(file, options.checkout);
    if (read.state === "none") return status("missing", `${file} does not exist`);
    if (read.state === "refused") return status("error", read.detail);
    return read.settings;
  };
  const ask = (
    settings: Settings,
    input: VerificationInput,
    limits: Limits,
    signal?: AbortSignal,
  ) =>
    options.run
      ? options.run(request(input, limits), limits, signal)
      : runEngine(settings, request(input, limits), limits, signal, how());

  return {
    async inspect({ signal, start = true } = {}) {
      const settings = configured();
      if ("state" in settings) return settings;
      const at = {
        platform,
        path: settings.path,
        sha256: settings.sha256,
        containment: null as Containment | null,
      };
      if (!options.run)
        try {
          const actual = sha256(readFileSync(settings.path));
          if (actual !== settings.sha256)
            return {
              ...at,
              state: "incompatible",
              version: null,
              detail: `the engine's SHA-256 is ${actual}, not the configured one`,
            };
        } catch {
          return {
            ...at,
            state: "missing",
            version: null,
            detail: "the configured engine cannot be read",
          };
        }
      if (!start)
        return {
          ...at,
          state: "disabled",
          version: null,
          detail: "it is as configured; it was not started",
        };
      const run = await ask(settings, PROBE, LimitsSchema.parse({ timeoutMs: 5000 }), signal);
      at.containment = how();
      if (run.stopped) return { ...at, state: "error", version: null, detail: run.detail };
      const reply = parse(run.stdout);
      if (!reply)
        return {
          ...at,
          state: "incompatible",
          version: null,
          detail: `it does not speak protocol ${PROTOCOL}`,
        };
      if (reply.engine !== ENGINE.version)
        return {
          ...at,
          state: "incompatible",
          version: reply.engine,
          detail: `it is version ${reply.engine}; this package needs ${ENGINE.version}`,
        };
      return { ...at, state: "ready", version: reply.engine, detail: "it answers" };
    },

    async verify(raw, rawLimits, signal) {
      const input = InputSchema.parse(raw);
      const limits = LimitsSchema.parse(rawLimits);
      const settings = configured();
      const known = "state" in settings ? null : settings;
      const engine = {
        id: ENGINE.id,
        version: null as string | null,
        sha256: known?.sha256 ?? null,
        compiler: ENGINE.compiler,
        checker: ENGINE.checker,
        containment: null as Containment | null,
      };
      const base = {
        schema: REPORT_SCHEMA,
        repository: input.repository,
        head: input.head,
        model: input.model,
        inputDigest: inputDigest(input, limits),
        policyDigest: input.policyDigest ?? null,
        bounds: input.bounds,
        limits,
        engine,
      } as const;
      const without = (outcome: Outcome, reason: Reason, detail: string): VerificationReport => ({
        ...base,
        outcome,
        reason,
        detail: detail.slice(0, 2000),
        weakened: input.weaken === 0 ? null : `guard ${input.weaken}`,
        complete: false,
        states: 0,
        transitions: 0,
        depth: 0,
        relevant: 0,
        property: null,
        witness: [],
        imports: [],
        circles: [],
        gaps: [],
      });
      if (!known) {
        const s = settings as EngineStatus;
        return without(
          s.state === "unsupported" ? "unsupported" : "error",
          "engine-missing",
          s.detail,
        );
      }
      const run = await ask(known, input, limits, signal);
      if (run.started !== false) engine.containment = how();
      if (run.stopped) {
        const bounded = ["timeout", "memory-limit", "output-limit", "input-limit", "cancelled"];
        return without(
          bounded.includes(run.stopped) ? "inconclusive" : "error",
          run.stopped,
          run.detail,
        );
      }
      const reply = parse(run.stdout);
      if (!reply)
        return without(
          "error",
          "malformed-reply",
          "the engine's answer does not follow the protocol",
        );
      if (reply.engine !== ENGINE.version)
        return without("error", "engine-incompatible", `the engine is version ${reply.engine}`);
      if (reply.model !== input.model || reply.id !== base.inputDigest)
        return without("error", "identity-mismatch", "the engine answered another question");
      return judge(input, limits, reply, without, base);
    },
  };
}

function parse(stdout: string): Reply | null {
  try {
    return Reply.parse(JSON.parse(stdout));
  } catch {
    return null;
  }
}

/** The answer, checked against what was asked: nothing here can turn a doubt into a proof. */
function judge(
  input: VerificationInput,
  limits: Limits,
  reply: Reply,
  without: (o: Outcome, r: Reason, d: string) => VerificationReport,
  base: Omit<
    VerificationReport,
    | "outcome"
    | "reason"
    | "detail"
    | "weakened"
    | "complete"
    | "states"
    | "transitions"
    | "depth"
    | "relevant"
    | "property"
    | "witness"
    | "imports"
    | "circles"
    | "gaps"
  >,
): VerificationReport {
  const graph = input.model === "graph-policy/v1";
  if (graph !== (reply.graph !== null) && ["proved", "counterexample"].includes(reply.outcome))
    return without("error", "malformed-reply", "the answer has the wrong form for its model");
  const g = reply.graph;
  if (graph && g) {
    // It must have read all that it was given.
    const edges = (input.graph?.edges.length ?? 0) / 4;
    if (g.files !== input.graph?.files.length || g.edges !== edges)
      return without(
        "error",
        "identity-mismatch",
        "the engine judged other facts than it was given",
      );
  }
  const found = graph ? (g ? g.imports.length + g.circles.length : 0) : reply.witness.length;
  const consistent =
    reply.outcome === "counterexample"
      ? found > 0 && (graph || reply.property !== "")
      : reply.outcome === "proved"
        ? found === 0 &&
          (g?.gaps.length ?? 0) === 0 &&
          !g?.broken &&
          reply.property === "" &&
          reply.reason === "" &&
          (graph || (reply.states > 0 && reply.relevant <= reply.states))
        : true;
  // What was asked can already rule a proof out, whatever the engine says of it.
  const asked = input.graph;
  const absent = (asked?.required ?? []).some(
    (id) =>
      !asked?.analyzers.some((a) => a.id === id && ["complete", "partial"].includes(a.status)),
  );
  if (graph && reply.outcome === "proved" && ((asked?.gaps.length ?? 0) > 0 || absent))
    return without("error", "malformed-reply", "it calls facts proved that are incomplete");
  if (graph && (reply.witness.length > 0 || (g && g.judged_edges !== reply.relevant)))
    return without("error", "malformed-reply", "the answer has the wrong form for its model");
  if (!consistent)
    return without("error", "malformed-reply", "the answer's verdict and its evidence disagree");

  let outcome: Outcome = reply.outcome;
  let reason: Reason | null = null;
  let detail = reply.reason.slice(0, 2000);
  if (outcome === "inconclusive")
    reason = g?.gaps.length
      ? "incomplete-facts"
      : !graph && reply.states >= limits.maxStates
        ? "state-limit"
        : "empty-subject";
  if (outcome === "unsupported") reason = "unsupported-semantics";
  if (outcome === "error") reason = "malformed-reply";
  if (
    outcome === "proved" &&
    (reply.relevant === 0 || (!graph && reply.states > limits.maxStates))
  ) {
    outcome = "inconclusive";
    reason = reply.relevant === 0 ? "empty-subject" : "state-limit";
    detail = "the engine's own numbers do not support a proof";
  }
  if (outcome === "proved") detail = graph ? PROVED.graph : PROVED.model;
  const report: VerificationReport = {
    ...base,
    engine: { ...base.engine, version: reply.engine },
    outcome,
    reason,
    detail,
    weakened: input.weaken === 0 ? null : reply.guards[input.weaken - 1] || `guard ${input.weaken}`,
    complete:
      outcome === "proved" ||
      (graph && outcome === "counterexample" && (g?.gaps.length ?? 1) === 0),
    states: reply.states,
    transitions: reply.transitions,
    depth: reply.depth,
    relevant: reply.relevant,
    property: reply.property || null,
    witness: reply.witness.map((s) => ({
      action: s.action,
      state: s.policy ?? s.dispatcher ?? {},
    })),
    imports: (g?.imports ?? []).map((i) => ({
      from: i.from,
      to: i.to,
      fromDomain: i.from_domain,
      toDomain: i.to_domain,
    })),
    circles: [...(g?.circles ?? [])],
    gaps: [...(g?.gaps ?? [])],
  };
  // Nothing leaves here that a reader of reports would refuse.
  return ReportSchema.safeParse(report).success
    ? report
    : without("error", "malformed-reply", "the answer does not fit a report");
}

/** Whether a stored report is about exactly this head, question and engine: else it is stale. */
export function isCurrent(
  report: VerificationReport,
  now: { readonly head: string; readonly inputDigest: string; readonly engineSha256: string },
): boolean {
  return (
    report.head === now.head &&
    report.inputDigest === now.inputDigest &&
    report.engine.sha256 === now.engineSha256
  );
}
