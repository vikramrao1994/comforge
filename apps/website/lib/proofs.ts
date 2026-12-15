/**
 * The homepage's recorded proof, as typed facts: the knowledge search and section read
 * (components/ContextFlow.vue), the hook's denial (OperationGate), the artifact exchange and the
 * interrupted delivery (DeliveryTrail).
 *
 * Source: the structured evidence the demo recorder keeps beside each transcript
 * (docs/demos/data/<demo>.json, `comforge-demo-evidence/v1`, written by tooling/demos/demos.ts from
 * the same run as the transcript, against the published packages and a local synthetic GitHub;
 * `bun run validate demos` re-records it in CI and fails on any difference). JSON records are
 * parsed as JSON and validated with a schema; the one record that is text (the artifact SDK
 * program's output) goes through a single line grammar in which every line must match.
 *
 * Joins are checked, not assumed: the section read belongs to the document found; the commit
 * verified is the commit published and completed; the file refused is one that was attached; the
 * operation ids are the same across the ledger's snapshots. Anything missing, ambiguous,
 * malformed, inconsistent or in an unknown state is a build problem naming the file and record;
 * nothing is inferred or defaulted. The raw transcript stays one click away.
 */
import { z } from "zod";

export const DEMO_DATA = "docs/demos/data";

/** Where a fact was recorded: a demo's evidence record and the transcript that shows it. */
export interface Ref {
  demo: string;
  record: string;
  source: string;
}

const Evidence = z.object({
  schema: z.literal("comforge-demo-evidence/v1"),
  demo: z.string(),
  title: z.string(),
  transcript: z.string(),
  world: z.string(),
  packages: z.record(z.string(), z.string().nullable()),
  records: z.record(
    z.string(),
    z.object({
      command: z.string(),
      exit: z.number().int(),
      json: z.unknown().optional(),
      lines: z.array(z.string()).optional(),
    }),
  ),
});
type EvidenceFile = z.infer<typeof Evidence>;

export class ProofProblem extends Error {}

const sha = z.string().regex(/^[0-9a-f]{40}$/);
export const OPERATION_STATES = [
  "reserved",
  "sending",
  "succeeded",
  "failed",
  "indeterminate",
  "abandoned",
] as const;
type OperationState = (typeof OPERATION_STATES)[number];

// ---------------------------------------------------------------- record access

function load(read: (rel: string) => string, demo: string): EvidenceFile {
  const file = `${DEMO_DATA}/${demo}.json`;
  let raw: unknown;
  try {
    raw = JSON.parse(read(file));
  } catch (e) {
    throw new ProofProblem(
      `${file}: not readable JSON (${(e as Error).message}); run bun tooling/demos/demos.ts --demo ${demo}`,
    );
  }
  const parsed = Evidence.safeParse(raw);
  if (!parsed.success)
    throw new ProofProblem(
      `${file}: not a comforge-demo-evidence/v1 file: ${parsed.error.issues[0]?.message}`,
    );
  if (parsed.data.demo !== demo) throw new ProofProblem(`${file}: names demo ${parsed.data.demo}`);
  return parsed.data;
}

function json<T>(
  e: EvidenceFile,
  record: string,
  schema: z.ZodType<T>,
  exit = 0,
): { value: T; ref: Ref } {
  const r = e.records[record];
  const where = `${DEMO_DATA}/${e.demo}.json record "${record}"`;
  if (!r) throw new ProofProblem(`${where} is missing`);
  if (r.exit !== exit) throw new ProofProblem(`${where} exited ${r.exit}, expected ${exit}`);
  if (r.json === undefined) throw new ProofProblem(`${where} is not JSON`);
  const parsed = schema.safeParse(r.json);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new ProofProblem(`${where}: ${i?.path.join(".") || "(root)"}: ${i?.message}`);
  }
  return { value: parsed.data, ref: { demo: e.demo, record, source: e.transcript } };
}

function lines(e: EvidenceFile, record: string, exit = 0): { value: string[]; ref: Ref } {
  const r = e.records[record];
  const where = `${DEMO_DATA}/${e.demo}.json record "${record}"`;
  if (!r) throw new ProofProblem(`${where} is missing`);
  if (r.exit !== exit) throw new ProofProblem(`${where} exited ${r.exit}, expected ${exit}`);
  if (!r.lines) throw new ProofProblem(`${where} has no recorded lines`);
  return { value: r.lines, ref: { demo: e.demo, record, source: e.transcript } };
}

function one<T>(items: T[], what: string): T {
  if (items.length !== 1)
    throw new ProofProblem(`expected exactly one ${what}, found ${items.length}`);
  return items[0] as T;
}

const plural = (n: number, singular: string, many: string) => `${n} ${n === 1 ? singular : many}`;

// ---------------------------------------------------------------- knowledge

const Section = z.object({
  heading: z.string(),
  lines: z.object({ start: z.number().int(), end: z.number().int() }),
  snippet: z.string().optional(),
  bytes: z.number().int().optional(),
  content: z.string().optional(),
});
type SectionT = z.infer<typeof Section>;
const Document = z.object({
  path: z.string(),
  title: z.string(),
  committed: z.boolean(),
  gitState: z.string(),
});
const Search = z.object({
  kind: z.literal("search"),
  freshness: z.object({ status: z.string(), head: sha, indexedHead: sha }),
  results: z
    .array(
      z.object({ rank: z.number().int(), document: Document, sections: z.array(Section).min(1) }),
    )
    .min(1),
});
const Get = z.object({ document: Document, sections: z.array(Section).length(1) });

export interface KnowledgeProof {
  query: string;
  result: {
    path: string;
    title: string;
    heading: string;
    lines: [number, number];
    snippet: string;
    committed: boolean;
  };
  others: { path: string; heading: string }[];
  freshness: { status: string; head: string; current: boolean };
  section: { heading: string; lines: [number, number]; bytes: number; text: string };
  refs: Ref[];
}

function knowledge(read: (rel: string) => string): KnowledgeProof {
  const e = load(read, "decision-search");
  const search = json(e, "search", Search);
  const get = json(e, "section", Get);
  const query = e.records.search?.command.match(
    /^comforge knowledge search "([^"]+)" --json$/,
  )?.[1];
  if (!query)
    throw new ProofProblem(
      `${DEMO_DATA}/decision-search.json record "search": the command names no query`,
    );
  const top = one(
    search.value.results.filter((r) => r.rank === 1),
    "rank-1 result",
  );
  const hit = top.sections[0] as SectionT;
  const section = get.value.sections[0] as SectionT;
  // The section read must come from the document the search found.
  if (get.value.document.path !== top.document.path)
    throw new ProofProblem(
      `decision-search: the section read is from ${get.value.document.path}, the search found ${top.document.path}`,
    );
  if (section.content === undefined || section.bytes === undefined)
    throw new ProofProblem(`decision-search record "section": the section has no content or size`);
  return {
    query,
    result: {
      path: top.document.path,
      title: top.document.title,
      heading: hit.heading,
      lines: [hit.lines.start, hit.lines.end],
      snippet: (hit.snippet ?? "")
        .replace(/[«»]/g, "")
        .replace(/^##\s+.*?\s+-\s+/, "")
        .trim(),
      committed: top.document.committed,
    },
    others: search.value.results
      .filter((r) => r.rank !== 1)
      .map((r) => ({ path: r.document.path, heading: (r.sections[0] as SectionT).heading })),
    freshness: {
      status: search.value.freshness.status,
      head: search.value.freshness.head.slice(0, 7),
      current: search.value.freshness.head === search.value.freshness.indexedHead,
    },
    section: {
      heading: section.heading,
      lines: [section.lines.start, section.lines.end],
      bytes: section.bytes,
      text: section.content.replace(/^##[^\n]*\n+/, "").trim(),
    },
    refs: [search.ref, get.ref],
  };
}

// ---------------------------------------------------------------- governance

const Doctor = z.object({
  checks: z.array(
    z.object({
      id: z.string(),
      status: z.enum(["pass", "warn", "fail", "skip"]),
      detail: z.string(),
    }),
  ),
});
const Status = z.object({
  initiative: z.string(),
  lastValidation: z.object({
    commit: sha,
    status: z.enum(["PASS", "FAIL", "UNAVAILABLE"]),
    commands: z.array(z.object({ name: z.string(), exitStatus: z.number().int() })).min(1),
  }),
  lastPublication: z.object({ commit: sha, prNumber: z.number().int() }),
  lastCompletion: z.object({ commit: sha, outcome: z.string(), prNumber: z.number().int() }),
});
const HookDecision = z.object({
  hookSpecificOutput: z.object({
    permissionDecision: z.enum(["deny", "ask", "allow"]),
    permissionDecisionReason: z.string(),
  }),
});

export interface GovernanceProof {
  initiative: string;
  trustedBase: { status: string; detail: string };
  candidate: { commit: string; status: string; checks: { name: string; exit: number }[] };
  accepted: { commit: string; pullRequest: number; outcome: string };
  /** A separate recorded example (another demo run), not a step of the initiative above. */
  denied: { decision: string; command: string; rule: string; mode: string; route: string };
  refs: Ref[];
}

function governance(read: (rel: string) => string): GovernanceProof {
  const flow = load(read, "first-workflow");
  const hook = load(read, "tool-call-hook");
  const doctor = json(flow, "doctor", Doctor);
  const status = json(flow, "status", Status);
  const denied = json(hook, "denied", HookDecision);
  const trusted = one(
    doctor.value.checks.filter((c) => c.id === "trusted-config"),
    "trusted-config check",
  );
  const s = status.value;
  // One initiative: what was published and completed must be the commit that was verified.
  if (
    s.lastPublication.commit !== s.lastValidation.commit ||
    s.lastCompletion.commit !== s.lastValidation.commit
  )
    throw new ProofProblem(
      `first-workflow record "status": validated ${s.lastValidation.commit}, published ${s.lastPublication.commit}, completed ${s.lastCompletion.commit}`,
    );
  if (s.lastCompletion.prNumber !== s.lastPublication.prNumber)
    throw new ProofProblem(
      `first-workflow record "status": completion names PR #${s.lastCompletion.prNumber}, publication #${s.lastPublication.prNumber}`,
    );
  const reason = denied.value.hookSpecificOutput.permissionDecisionReason;
  const m = reason.match(
    /policy \((\w+)\) denied this call before it ran \[([\w-]+): ([^\]]+)\]\. Push through Comforge instead: `([^`]+)`, then `([^`]+)`/,
  );
  if (!m)
    throw new ProofProblem(
      `tool-call-hook record "denied": the reason does not name a mode, rule, command and route`,
    );
  return {
    initiative: s.initiative,
    trustedBase: { status: trusted.status, detail: trusted.detail },
    candidate: {
      commit: s.lastValidation.commit,
      status: s.lastValidation.status,
      checks: s.lastValidation.commands.map((c) => ({ name: c.name, exit: c.exitStatus })),
    },
    accepted: {
      commit: s.lastPublication.commit,
      pullRequest: s.lastPublication.prNumber,
      outcome: s.lastCompletion.outcome,
    },
    denied: {
      decision: denied.value.hookSpecificOutput.permissionDecision,
      mode: m[1] as string,
      rule: m[2] as string,
      command: m[3] as string,
      route: `${m[4]}, then ${m[5]}`,
    },
    refs: [doctor.ref, status.ref, denied.ref],
  };
}

// ---------------------------------------------------------------- artifacts

/**
 * The artifact SDK program's output (recipe 20, recorded by the artifact-exchange demo). Its
 * format is this grammar: every line is a step heading or one of these records, or the record is
 * refused.
 */
const ARTIFACT_LINES = {
  step: /^# (\d+)\. (.+)$/,
  attached:
    /^ {2}(art_[0-9a-f]{24}) {2}(\S+)\s+(reference|evidence|input|output|review)\s+(github-[a-z-]+)\s+sha256 ([0-9a-f]{12})(?: commit ([0-9a-f]{7}))?$/,
  listed: /^ {2}(\S+): (\d+) bytes, trusted=(true|false), superseded=(true|false)$/,
  pulled: /^ {2}verified {2}~\/pulled\/(art_[0-9a-f]{24})-(\S+)$/,
  refused: /^ {2}(\S+): verified=(true|false) \(([a-z-]+): (art_[0-9a-f]{24}): ([a-z-]+)\)$/,
} as const;

export interface ArtifactsProof {
  files: {
    id: string;
    name: string;
    purpose: string;
    sha256: string;
    bytes: number | null;
    commit: string | null;
    supersededBy: string | null;
  }[];
  pulled: { id: string; name: string }[];
  refused: { id: string; name: string; code: string; detail: string };
  refs: Ref[];
}

export function parseArtifactLines(text: string[], where: string): Omit<ArtifactsProof, "refs"> {
  const attached: {
    id: string;
    name: string;
    purpose: string;
    sha256: string;
    commit: string | null;
  }[] = [];
  const listed = new Map<string, number>();
  const pulled: { id: string; name: string }[] = [];
  const refused: { id: string; name: string; verified: boolean; code: string; detail: string }[] =
    [];
  for (const [i, line] of text.entries()) {
    const at = `${where} line ${i + 1}`;
    let m = line.match(ARTIFACT_LINES.step);
    if (m) continue;
    m = line.match(ARTIFACT_LINES.attached);
    if (m) {
      attached.push({
        id: m[1] as string,
        name: m[2] as string,
        purpose: m[3] as string,
        sha256: m[5] as string,
        commit: m[6] ?? null,
      });
      continue;
    }
    m = line.match(ARTIFACT_LINES.listed);
    if (m) {
      if (listed.has(m[1] as string)) throw new ProofProblem(`${at}: ${m[1]} is listed twice`);
      listed.set(m[1] as string, Number(m[2]));
      continue;
    }
    m = line.match(ARTIFACT_LINES.pulled);
    if (m) {
      pulled.push({ id: m[1] as string, name: m[2] as string });
      continue;
    }
    m = line.match(ARTIFACT_LINES.refused);
    if (m) {
      refused.push({
        name: m[1] as string,
        verified: m[2] === "true",
        code: m[3] as string,
        id: m[4] as string,
        detail: m[5] as string,
      });
      continue;
    }
    throw new ProofProblem(`${at} is not in the artifact output grammar: ${JSON.stringify(line)}`);
  }
  if (new Set(attached.map((a) => a.id)).size !== attached.length)
    throw new ProofProblem(`${where}: an artifact id is attached twice`);
  // A later revision of a name supersedes the earlier one; a pull takes current revisions only.
  const latest = new Map<string, string>();
  for (const a of attached) latest.set(a.name, a.id);
  for (const p of pulled) {
    const a = attached.find((x) => x.id === p.id);
    if (!a || a.name !== p.name)
      throw new ProofProblem(
        `${where}: pulled ${p.id} (${p.name}) was never attached under that name`,
      );
    if (latest.get(p.name) !== p.id)
      throw new ProofProblem(
        `${where}: pulled ${p.id}, which a later revision of ${p.name} supersedes`,
      );
  }
  const refusal = one(refused, `integrity refusal in ${where}`);
  const refusedFile = attached.find((a) => a.id === refusal.id);
  if (!refusedFile || refusedFile.name !== refusal.name)
    throw new ProofProblem(
      `${where}: the refused ${refusal.id} (${refusal.name}) was never attached`,
    );
  if (refusal.verified) throw new ProofProblem(`${where}: the refusal line says verified=true`);
  return {
    files: attached.map((a) => ({
      ...a,
      // A listed size is per name and taken before any revision, so only the first revision has one.
      bytes:
        attached.find((x) => x.name === a.name)?.id === a.id ? (listed.get(a.name) ?? null) : null,
      supersededBy: latest.get(a.name) !== a.id ? (latest.get(a.name) as string) : null,
    })),
    pulled,
    refused: { id: refusal.id, name: refusal.name, code: refusal.code, detail: refusal.detail },
  };
}

function artifacts(read: (rel: string) => string): ArtifactsProof {
  const e = load(read, "artifact-exchange");
  const out = lines(e, "exchange");
  return {
    ...parseArtifactLines(out.value, `${DEMO_DATA}/artifact-exchange.json record "exchange"`),
    refs: [out.ref],
  };
}

// ---------------------------------------------------------------- ledger

const Operation = z.object({
  kind: z.string(),
  operationId: z.string(),
  state: z.enum(OPERATION_STATES),
});
const RecoverPlan = z.object({
  executed: z.literal(false),
  initiative: z.string(),
  operations: z.array(Operation).min(1),
  unresolved: z.array(z.string()),
});
const Reconciled = z.array(
  z.object({
    operationId: z.string(),
    status: z.enum(OPERATION_STATES),
    resource: z.unknown(),
    reason: z.string(),
  }),
);
const PullRequests = z.object({
  pullRequests: z.array(z.object({ number: z.number().int(), headRef: z.string() })),
});

export interface LedgerProof {
  initiative: string;
  /** One continuous run: the state of every recorded write after each stage. */
  stages: {
    label: string;
    states: { kind: string; operationId: string; state: OperationState }[];
    note: string;
  }[];
  pullRequests: number[];
  refs: Ref[];
}

/** `key: <json>` from a CLI's text output: for the one shown step that has no --json twin. */
function keyedJson(text: string[], key: string, where: string): unknown {
  const line = one(
    text.filter((l) => l.startsWith(`  ${key}: `)),
    `"${key}:" line in ${where}`,
  );
  try {
    return JSON.parse(line.slice(key.length + 4));
  } catch {
    throw new ProofProblem(`${where}: the "${key}" value is not JSON`);
  }
}

function ledger(read: (rel: string) => string): LedgerProof {
  const e = load(read, "interrupted-recovery");
  const interrupted = json(e, "interrupted", RecoverPlan);
  const run = lines(e, "reconciled", 4);
  const where = `${DEMO_DATA}/interrupted-recovery.json record "reconciled"`;
  const after = z.array(Operation).safeParse(keyedJson(run.value, "operations", where));
  const reconciled = Reconciled.safeParse(keyedJson(run.value, "reconciled", where));
  if (!after.success || !reconciled.success)
    throw new ProofProblem(`${where}: operations or reconciled do not match their schema`);
  const abandoned = json(e, "abandoned", RecoverPlan);
  const prs = json(e, "pullRequests", PullRequests);
  // The same writes, in the same order, in every snapshot of the one initiative.
  const ids = (ops: { operationId: string }[]) => ops.map((o) => o.operationId).join(",");
  if (
    ids(after.data) !== ids(interrupted.value.operations) ||
    ids(abandoned.value.operations) !== ids(interrupted.value.operations)
  )
    throw new ProofProblem(
      `${DEMO_DATA}/interrupted-recovery.json: the operations differ between snapshots`,
    );
  if (interrupted.value.initiative !== abandoned.value.initiative)
    throw new ProofProblem(
      `${DEMO_DATA}/interrupted-recovery.json: the snapshots name different initiatives`,
    );
  for (const r of reconciled.data)
    if (!interrupted.value.unresolved.includes(r.operationId))
      throw new ProofProblem(`${where}: reconciled ${r.operationId}, which was not unresolved`);
  const strip = (ops: z.infer<typeof Operation>[]) =>
    ops.map(({ kind, operationId, state }) => ({ kind, operationId, state }));
  const uncertain = after.data.filter((o) => o.state === "indeterminate").length;
  return {
    initiative: interrupted.value.initiative,
    stages: [
      {
        label: "Connection lost",
        states: strip(interrupted.value.operations),
        note: `GitHub's answer was lost for ${plural(interrupted.value.unresolved.length, "write", "writes")}, so its outcome is uncertain; nothing is resent`,
      },
      {
        label: "recover --execute",
        states: strip(after.data),
        note: `searched GitHub (${reconciled.data.map((r) => r.reason.split(";")[0]).join("; ")}); ${plural(uncertain, "write stays", "writes stay")} uncertain`,
      },
      {
        label: "recover --abandon",
        states: strip(abandoned.value.operations),
        note: `given up explicitly; ${plural(abandoned.value.unresolved.length, "write", "writes")} left unresolved`,
      },
    ],
    pullRequests: prs.value.pullRequests.map((p) => p.number),
    refs: [interrupted.ref, run.ref, abandoned.ref, prs.ref],
  };
}

// ---------------------------------------------------------------- all

export interface Proofs {
  knowledge: KnowledgeProof;
  governance: GovernanceProof;
  artifacts: ArtifactsProof;
  ledger: LedgerProof;
}

/** Every layer's proof from the demos' recorded evidence, or every reason it cannot be built. */
export function buildProofs(read: (rel: string) => string): {
  proofs: Proofs | null;
  problems: string[];
} {
  const problems: string[] = [];
  const attempt = <T>(f: () => T): T | null => {
    try {
      return f();
    } catch (e) {
      if (e instanceof ProofProblem) {
        problems.push(`homepage proof: ${e.message}`);
        return null;
      }
      throw e;
    }
  };
  const k = attempt(() => knowledge(read));
  const g = attempt(() => governance(read));
  const a = attempt(() => artifacts(read));
  const l = attempt(() => ledger(read));
  return {
    proofs: k && g && a && l ? { knowledge: k, governance: g, artifacts: a, ledger: l } : null,
    problems,
  };
}
