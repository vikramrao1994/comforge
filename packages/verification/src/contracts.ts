/**
 * The contracts of the optional verification layer.
 *
 * A report says what a model checker found out about a MODEL, within stated bounds. It is evidence:
 * it approves nothing, starts nothing and overrides no validation result. `proved` is reserved for a
 * walk that reached every state of the declared finite space and met the property's subject in it;
 * every limit, missing fact or doubt is something else.
 */

import { z } from "zod";
import { CONTAINMENTS, type Containment } from "./containment.ts";

/** This package's version; the release version step rewrites it. */
export const VERIFICATION_VERSION = "0.1.0";
export const INPUT_SCHEMA = "comforge-verification-input/v1";
export const REPORT_SCHEMA = "comforge-verification-report/v1";
/** The version of the JSON exchanged with the engine (engine/src/main.blood). */
export const PROTOCOL = 1;

/**
 * The engine this version was written against. `verify` is the upstream library that holds the model
 * checker; engine/package.lock pins the same commit and content.
 */
export const ENGINE = {
  id: "blood",
  version: "0.5.0",
  compiler: "0.0.25",
  source: "https://github.com/anomalyco/blood",
  commit: "427981f4d5a53da52eaa1f70b75170bd23c2de46",
  checker: "blake3:aba798d9b2015ce8b0b00bd7c4b261c4eb4dce4e5ebe5681493b44d6226e4b0a",
} as const;

/** Where upstream publishes a compiler that this repository's recipe was checked with. */
export const PLATFORMS = ["darwin-arm64", "linux-arm64", "linux-x64"] as const;

export const MODEL_IDS = [
  "graph-policy/v1",
  "policy-relaxation/v1",
  "dispatcher-lifecycle/v1",
  "dispatcher-launch/v1",
  "dispatcher-completion/v1",
] as const;
export type ModelId = (typeof MODEL_IDS)[number];

export const SCOPES = ["graph", "policy", "dispatcher"] as const;
export type Scope = (typeof SCOPES)[number];

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Commit = z.string().regex(/^[0-9a-f]{40}$/);

export const LimitsSchema = z
  .object({
    timeoutMs: z.number().int().min(100).max(600_000).default(10_000),
    /** The two-job dispatcher model has 202,704 states: a lower limit makes it inconclusive. */
    maxStates: z.number().int().min(1).max(5_000_000).default(500_000),
    maxInputBytes: z
      .number()
      .int()
      .min(1024)
      .max(64 * 1024 * 1024)
      .default(16 * 1024 * 1024),
    maxOutputBytes: z
      .number()
      .int()
      .min(1024)
      .max(64 * 1024 * 1024)
      .default(8 * 1024 * 1024),
    maxMemoryMiB: z.number().int().min(32).max(16_384).default(1024),
  })
  .strict();
export type Limits = z.infer<typeof LimitsSchema>;

export const BoundsSchema = z
  .object({
    candidates: z.number().int().min(1).max(4),
    jobs: z.number().int().min(1).max(2),
    workers: z.number().int().min(1).max(2),
    attempts: z.number().int().min(1).max(5),
    concurrent: z.number().int().min(1).max(2),
  })
  .strict();
export type Bounds = z.infer<typeof BoundsSchema>;

/** The graph facts that the oracle judges. Edges are four numbers each: from, to, kind, relation. */
/**
 * The two long lists are looked at and not copied: a schema of numbers makes a new list of them, which for
 * 100,000 files is most of the memory that the whole question takes.
 */
const Paths = z.custom<string[]>(
  (v) => Array.isArray(v) && v.every((p) => typeof p === "string" && p !== ""),
  "a list of paths",
);
const Edges = z.custom<number[]>(
  (v) => Array.isArray(v) && v.length % 4 === 0 && v.every((n) => Number.isInteger(n) && n >= 0),
  "four whole numbers for each edge",
);
export const GraphInputSchema = z
  .object({
    domains: z.array(
      z.object({ id: z.string(), root: z.string(), may_import: z.array(z.string()) }).strict(),
    ),
    files: Paths,
    edges: Edges,
    domain_rule: z.boolean(),
    ignore_kinds: z.array(z.number().int()),
    exceptions: z.array(z.object({ from_domain: z.string(), to_file: z.string() }).strict()),
    cycle_rule: z.boolean(),
    cycle_kinds: z.array(z.number().int()),
    cycle_relations: z.array(z.number().int()),
    cycle_owned_only: z.boolean(),
    required: z.array(z.string()),
    configured: z.array(z.string()),
    analyzers: z.array(z.object({ id: z.string(), status: z.string() }).strict()),
    gaps: z.array(z.string()),
  })
  .strict();
export type GraphInput = z.infer<typeof GraphInputSchema>;

export const InputSchema = z
  .object({
    schema: z.literal(INPUT_SCHEMA),
    repository: z.string().min(1).max(256),
    head: Commit,
    model: z.enum(MODEL_IDS),
    bounds: BoundsSchema,
    /** 0 is the model as it is. Another number leaves out one guard, for a test only. */
    weaken: z.number().int().min(0).max(64),
    graph: GraphInputSchema.optional(),
    /** The policy that the graph input was made from. */
    policyDigest: Sha256.optional(),
  })
  .strict();
export type VerificationInput = z.infer<typeof InputSchema>;

export const OUTCOMES = [
  "proved",
  "counterexample",
  "inconclusive",
  "unsupported",
  "error",
] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Why a result is not a proof, for a program; `detail` says it in words. */
export const REASONS = [
  "state-limit",
  "timeout",
  "memory-limit",
  "output-limit",
  "input-limit",
  "cancelled",
  "incomplete-facts",
  "empty-subject",
  "unsupported-semantics",
  "engine-missing",
  "engine-changed",
  "engine-incompatible",
  "engine-crashed",
  "malformed-reply",
  "identity-mismatch",
] as const;
export type Reason = (typeof REASONS)[number];

const State = z.record(z.string(), z.unknown());
export const WitnessStepSchema = z.object({ action: z.string().max(300), state: State }).strict();
const Imported = z
  .object({ from: z.string(), to: z.string(), fromDomain: z.string(), toDomain: z.string() })
  .strict();
const Circle = z.object({ files: z.array(z.string()), path: z.array(z.string()) }).strict();

export const ReportSchema = z
  .object({
    schema: z.literal(REPORT_SCHEMA),
    outcome: z.enum(OUTCOMES),
    reason: z.enum(REASONS).nullable(),
    detail: z.string().max(2000),
    repository: z.string(),
    head: Commit,
    model: z.enum(MODEL_IDS),
    /** Digest of everything that was asked, bounds and limits included. */
    inputDigest: Sha256,
    policyDigest: Sha256.nullable(),
    engine: z
      .object({
        id: z.literal(ENGINE.id),
        version: z.string().max(64).nullable(),
        sha256: Sha256.nullable(),
        compiler: z.string().max(64),
        checker: z.string().max(128),
        /** What the system denied the engine while it ran; null when it did not run. */
        containment: z.enum(CONTAINMENTS).nullable(),
      })
      .strict(),
    bounds: BoundsSchema,
    limits: LimitsSchema,
    /** The guard that was changed for a test; null for the model of the code as it is. */
    weakened: z.string().nullable(),
    /** Whether every state in the bounds was seen. */
    complete: z.boolean(),
    states: z.number().int().min(0),
    transitions: z.number().int().min(0),
    depth: z.number().int().min(0),
    /** How many states reach what the property is about. */
    relevant: z.number().int().min(0),
    property: z.string().max(300).nullable(),
    witness: z.array(WitnessStepSchema).max(10_000),
    imports: z.array(Imported),
    circles: z.array(Circle),
    gaps: z.array(z.string()),
  })
  .strict();
export type VerificationReport = z.infer<typeof ReportSchema>;

export const ENGINE_STATES = [
  "disabled",
  "missing",
  "unsupported",
  "incompatible",
  "ready",
  "error",
] as const;
export interface EngineStatus {
  readonly state: (typeof ENGINE_STATES)[number];
  readonly detail: string;
  readonly platform: string;
  readonly path: string | null;
  readonly sha256: string | null;
  readonly version: string | null;
  /** Null when it was not started: nothing was contained then. */
  readonly containment: Containment | null;
}

export interface VerificationEngine {
  /** `start: false` looks at the settings and the file's digest, and starts nothing. */
  inspect(options?: {
    readonly signal?: AbortSignal;
    readonly start?: boolean;
  }): Promise<EngineStatus>;
  verify(
    input: VerificationInput,
    limits: Limits,
    signal?: AbortSignal,
  ): Promise<VerificationReport>;
}

/**
 * Exit statuses, aligned with comforge's own: 0 all proved, 1 a counterexample, 4 anything less. A
 * report about a changed model says nothing about Comforge, so it is never a success.
 */
export function exitStatus(
  reports: readonly (Pick<VerificationReport, "outcome"> &
    Partial<Pick<VerificationReport, "weakened">>)[],
): 0 | 1 | 4 {
  if (reports.some((r) => r.outcome === "counterexample")) return 1;
  return reports.length > 0 &&
    reports.every((r) => r.outcome === "proved" && (r.weakened ?? null) === null)
    ? 0
    : 4;
}
