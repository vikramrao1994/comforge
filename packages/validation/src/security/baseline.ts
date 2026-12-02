/**
 * The security baseline: accepted findings, by stable identity, each with a reason and an
 * optional expiry.
 *
 * Trust: in a `check`, the baseline is read from the trusted base. Entries a change adds are
 * themselves a blocking finding (`baseline/addition`), so a change can never accept its own
 * findings; it can only propose a baseline (`comforge security baseline`), which takes effect once
 * it is part of the trusted base — through whatever review the repository already requires.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { compareStrings, isSafeRelativePath } from "../paths.ts";

export const BASELINE_SCHEMA = "comforge-security-baseline/v1";
const MAX_BASELINE_BYTES = 4 * 1024 * 1024;

const Entry = z
  .object({
    id: z.string().regex(/^sec1:[0-9a-f]{20}$/),
    rule: z.string().min(1).max(128),
    code: z.string().min(1).max(128),
    path: z.string().max(4096).refine(isSafeRelativePath).optional(),
    reason: z
      .string()
      .min(10, "say why this finding is accepted (at least 10 characters)")
      .max(2000)
      .refine((r) => !/^\s*(todo|tbd|fixme|xxx)\b/i.test(r), "a placeholder is not a reason"),
    /** ISO date (YYYY-MM-DD); from that day the entry no longer applies. */
    expires: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict();
export type BaselineEntry = z.infer<typeof Entry>;

const BaselineSchema = z
  .object({ schema: z.literal(BASELINE_SCHEMA), entries: z.array(Entry).max(10_000) })
  .strict();

export interface Baseline {
  readonly entries: readonly BaselineEntry[];
  readonly digest: string;
}

export class BaselineError extends Error {
  readonly issues: readonly string[];
  constructor(message: string, issues: readonly string[]) {
    super(message);
    this.issues = issues;
  }
}

export function parseBaseline(text: string, path: string): Baseline {
  if (Buffer.byteLength(text) > MAX_BASELINE_BYTES)
    throw new BaselineError(`${path} is larger than ${MAX_BASELINE_BYTES} bytes`, []);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new BaselineError(`${path} is not valid JSON`, [
      error instanceof Error ? error.message : String(error),
    ]);
  }
  const parsed = BaselineSchema.safeParse(raw);
  if (!parsed.success)
    throw new BaselineError(
      `${path} is not a valid ${BASELINE_SCHEMA}`,
      parsed.error.issues.slice(0, 20).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  const ids = new Set<string>();
  const dupes: string[] = [];
  for (const e of parsed.data.entries) {
    if (ids.has(e.id)) dupes.push(`duplicate entry ${e.id}`);
    ids.add(e.id);
  }
  if (dupes.length > 0) throw new BaselineError(`${path} has duplicate entries`, dupes);
  return {
    entries: parsed.data.entries,
    digest: createHash("sha256").update(text).digest("hex"),
  };
}

export const isExpired = (entry: BaselineEntry, today: string): boolean =>
  entry.expires !== undefined && entry.expires <= today;

/** Entries in `after` that are not in `before`, or whose reason or expiry changed. */
export function baselineDelta(
  before: Baseline | undefined,
  after: Baseline | undefined,
): { added: BaselineEntry[]; changed: BaselineEntry[] } {
  const prior = new Map((before?.entries ?? []).map((e) => [e.id, e]));
  const added: BaselineEntry[] = [];
  const changed: BaselineEntry[] = [];
  for (const e of after?.entries ?? []) {
    const p = prior.get(e.id);
    if (!p) added.push(e);
    else if (p.expires !== e.expires && (e.expires === undefined || (p.expires ?? "") < e.expires))
      changed.push(e);
  }
  return { added, changed };
}

/** A proposed baseline: the given findings, keeping existing entries' reasons and expiry. */
export function proposeBaseline(
  findings: readonly { id: string; rule: string; code: string; path?: string }[],
  existing: Baseline | undefined,
  reason: string | undefined,
): { schema: typeof BASELINE_SCHEMA; entries: Record<string, string>[] } {
  const prior = new Map((existing?.entries ?? []).map((e) => [e.id, e]));
  const seen = new Set<string>();
  const entries: Record<string, string>[] = [];
  for (const f of findings) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    const p = prior.get(f.id);
    entries.push({
      id: f.id,
      rule: f.rule,
      code: f.code,
      ...(f.path !== undefined && { path: f.path }),
      reason: p?.reason ?? reason ?? "",
      ...(p?.expires !== undefined && { expires: p.expires }),
    });
  }
  entries.sort((a, b) => compareStrings(a.id as string, b.id as string));
  return { schema: BASELINE_SCHEMA, entries };
}
