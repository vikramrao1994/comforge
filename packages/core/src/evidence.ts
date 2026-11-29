import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "./canonical.ts";
import { ISSUE_TYPE_MATRIX, ISSUE_TYPES, type IssueType } from "./completion.ts";

/**
 * Evidence contracts: what was observed about a candidate, the report skeleton rendered
 * from it, and the manifest that binds a report and its artifacts to one commit.
 *
 * Pure: no I/O, no environment, no clock. A caller reads files or git blobs, hashes them
 * and passes the results in; this module only validates, renders and compares. Nothing here
 * approves anything: a verified manifest says the bytes are the ones that were hashed, not
 * that the report is right.
 */

export const OBSERVATIONS_SCHEMA = "comforge-observations/v1";
export const MANIFEST_SCHEMA = "comforge-evidence-manifest/v2";

const SHA256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lowercase hex");
const COMMIT = z.string().regex(/^[0-9a-f]{40}$/, "a full commit SHA");
const REL_PATH = z
  .string()
  .min(1)
  .max(400)
  .refine(
    (p) =>
      !p.startsWith("/") &&
      !p.includes("\\") &&
      !p.includes("\0") &&
      !p.split("/").some((part) => part === ".." || part === "." || part === ""),
    "a repository-relative path without '..'",
  );

/** Every state a gate can be in; a gate with no record is `NOT_RUN`, never assumed passed. */
export const OBSERVED_GATE_STATUSES = [
  "PASS",
  "FAIL",
  "UNAVAILABLE",
  "SKIPPED",
  "NOT_RUN",
] as const;
export type ObservedGateStatus = (typeof OBSERVED_GATE_STATUSES)[number];

export const CHANGE_KINDS = ["added", "modified", "deleted", "renamed", "other"] as const;

export const OBSERVATION_LIMITS = { changedFiles: 2000, commands: 50, gates: 50 } as const;

export const ObservationsSchema = z
  .object({
    schema: z.literal(OBSERVATIONS_SCHEMA),
    repository: z.string().min(3).max(200),
    ticket: z.string().min(1).max(100),
    initiative: z.string().min(1).max(140),
    issueNumber: z.number().int().positive().nullable(),
    specification: z
      .object({ digest: SHA256.nullable(), digestVerified: z.boolean().nullable() })
      .strict(),
    base: z.object({ commit: COMMIT }).strict(),
    candidate: z.object({ commit: COMMIT, tree: COMMIT }).strict(),
    changed: z
      .object({
        files: z
          .array(
            z
              .object({
                path: REL_PATH,
                change: z.enum(CHANGE_KINDS),
                /** Null for a binary file. */
                additions: z.number().int().min(0).nullable(),
                deletions: z.number().int().min(0).nullable(),
              })
              .strict(),
          )
          .max(OBSERVATION_LIMITS.changedFiles),
        count: z.number().int().min(0),
        additions: z.number().int().min(0),
        deletions: z.number().int().min(0),
        /** True when `files` holds fewer entries than `count`. */
        truncated: z.boolean(),
      })
      .strict(),
    /** The lifecycle's validation of exactly `candidate.commit`, or null when there is none. */
    validation: z
      .object({
        status: z.enum(["PASS", "FAIL", "UNAVAILABLE"]),
        at: z.string().max(40),
        snapshot: z.boolean(),
        policy: z.enum(["configuration", "host"]),
        commands: z
          .array(
            z
              .object({
                name: z.string().max(200),
                exitStatus: z.number().int().nullable(),
                timedOut: z.boolean(),
                durationMs: z.number().min(0),
              })
              .strict(),
          )
          .max(OBSERVATION_LIMITS.commands),
        summary: z
          .object({ path: z.string().max(400), sha256: SHA256, bytes: z.number().int().min(0) })
          .strict()
          .nullable(),
        reason: z.string().max(500).nullable(),
      })
      .strict()
      .nullable(),
    gates: z
      .array(
        z
          .object({
            gate: z.string().min(1).max(200),
            status: z.enum(OBSERVED_GATE_STATUSES),
            detail: z.string().max(500).nullable(),
          })
          .strict(),
      )
      .max(OBSERVATION_LIMITS.gates),
    generatedBy: z.object({ tool: z.string().max(100), version: z.string().max(40) }).strict(),
  })
  .strict();
export type Observations = z.infer<typeof ObservationsSchema>;

/** SHA-256 of the scheme line and the canonical JSON: the identity of one set of facts. */
export function observationsDigest(observations: Observations): string {
  return createHash("sha256")
    .update(`${OBSERVATIONS_SCHEMA}\n${canonicalJson(observations)}`)
    .digest("hex");
}

/** One gate per validation command, from the recorded exit status; nothing is inferred. */
export function gatesFromValidation(validation: Observations["validation"]): Observations["gates"] {
  if (!validation)
    return [
      {
        gate: "validation",
        status: "NOT_RUN",
        detail: "no validation of this commit is recorded",
      },
    ];
  if (validation.status === "UNAVAILABLE")
    return [{ gate: "validation", status: "UNAVAILABLE", detail: validation.reason }];
  return validation.commands.map((c) => ({
    gate: c.name,
    status: c.timedOut ? "FAIL" : c.exitStatus === 0 ? "PASS" : "FAIL",
    detail: c.timedOut
      ? "timed out"
      : c.exitStatus === 0
        ? null
        : `exit status ${c.exitStatus ?? "none"}`,
  }));
}

// --- report skeleton --------------------------------------------------------------------

const REGION_NAMES = ["provenance", "gates", "changed", "not-passed"] as const;
export type ReportRegion = (typeof REGION_NAMES)[number];

/** The line a narrative section holds until its author replaces it. */
export const NARRATIVE_PLACEHOLDER = "> Not written yet. Replace this line with the author's text.";

const open = (name: string, digest: string) => `<!-- comforge:observed ${name} ${digest} -->`;
const close = (name: string) => `<!-- /comforge:observed ${name} -->`;

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
}

function regionBody(name: ReportRegion, o: Observations): string {
  switch (name) {
    case "provenance":
      return [
        "| | |",
        "|---|---|",
        `| Repository | \`${cell(o.repository)}\` |`,
        `| Ticket | \`${cell(o.ticket)}\` |`,
        `| Issue | ${o.issueNumber === null ? "none" : `#${o.issueNumber}`} |`,
        `| Specification digest | ${
          o.specification.digest === null
            ? "none"
            : `\`${o.specification.digest}\` (${
                o.specification.digestVerified === true
                  ? "verified"
                  : o.specification.digestVerified === false
                    ? "NOT verified"
                    : "verification unknown"
              })`
        } |`,
        `| Base commit | \`${o.base.commit}\` |`,
        `| Candidate commit | \`${o.candidate.commit}\` |`,
        `| Candidate tree | \`${o.candidate.tree}\` |`,
        `| Validation | ${
          o.validation === null
            ? "NOT RUN for this commit"
            : `${o.validation.status} at ${cell(o.validation.at)}${
                o.validation.snapshot ? ", in a fresh snapshot of the commit" : ""
              }`
        } |`,
      ].join("\n");
    case "gates":
      return [
        "| Gate | Status | Detail |",
        "|---|---|---|",
        ...o.gates.map(
          (g) => `| \`${cell(g.gate)}\` | **${g.status}** | ${cell(g.detail ?? "")} |`,
        ),
      ].join("\n");
    case "changed":
      return [
        `${o.changed.count} file(s) changed, +${o.changed.additions} −${o.changed.deletions}${
          o.changed.truncated ? ` (first ${o.changed.files.length} listed)` : ""
        }.`,
        "",
        "| Path | Change | + | − |",
        "|---|---|---|---|",
        ...o.changed.files.map(
          (f) =>
            `| \`${cell(f.path)}\` | ${f.change} | ${f.additions ?? "binary"} | ${
              f.deletions ?? "binary"
            } |`,
        ),
      ].join("\n");
    case "not-passed": {
      const rows = o.gates.filter((g) => g.status !== "PASS");
      return rows.length === 0
        ? "Every recorded gate passed. Gates that were never recorded are not listed anywhere: a gate absent from the table above was not observed."
        : rows
            .map((g) => `- \`${g.gate}\`: **${g.status}**${g.detail ? ` — ${g.detail}` : ""}`)
            .join("\n");
    }
  }
}

function region(name: ReportRegion, o: Observations, digest: string): string {
  return `${open(name, digest)}\n${regionBody(name, o)}\n${close(name)}`;
}

const SECTION_TITLES: Record<string, string> = {
  verdict: "Verdict",
  recommendations: "Recommendations",
  reproduction: "Reproduction",
  observations: "Observations",
  root_cause: "Root cause",
  recommendation: "Recommendation",
  options: "Options",
  tradeoffs: "Trade-offs",
  decision: "Decision",
  rationale: "Rationale",
  changed_behavior: "Changed behavior",
  hypothesis: "Hypothesis",
  method: "Method",
  results: "Results",
};

/** The narrative headings a report of this type must fill, in order. */
export function narrativeSections(type: IssueType): { key: string; title: string }[] {
  return [
    ...ISSUE_TYPE_MATRIX[type].sections.map((key) => ({ key, title: SECTION_TITLES[key] ?? key })),
    { key: "limitations", title: "Limitations" },
  ];
}

/**
 * The report skeleton: machine-filled regions rendered from the observations, and one
 * placeholder per narrative section the issue type requires. The author writes the
 * narrative and the judgement; every fact between `comforge:observed` markers is the
 * observations', and `checkReport` refuses a region that no longer says what they say.
 */
export function renderReportSkeleton(
  observations: Observations,
  options: { type: IssueType; title: string },
): string {
  const o = ObservationsSchema.parse(observations);
  const digest = observationsDigest(o);
  const title = options.title.replace(/[\r\n]+/g, " ").trim();
  const lines = [
    `# ${o.ticket} — ${title}`,
    "",
    "The tables between `comforge:observed` markers are generated from the recorded",
    "observations of the candidate commit. Do not edit them: change the code, verify again and",
    "regenerate. Everything else is the author's narrative and is not verified by any tool.",
    "",
    "## Provenance",
    "",
    region("provenance", o, digest),
    "",
  ];
  for (const section of narrativeSections(options.type).filter((s) => s.key !== "limitations"))
    lines.push(`## ${section.title}`, "", NARRATIVE_PLACEHOLDER, "");
  lines.push(
    "## Validation",
    "",
    region("gates", o, digest),
    "",
    "## Not run, skipped, failed or unavailable",
    "",
    region("not-passed", o, digest),
    "",
    "## Changed files",
    "",
    region("changed", o, digest),
    "",
    "## Limitations",
    "",
    NARRATIVE_PLACEHOLDER,
    "",
  );
  return lines.join("\n");
}

/**
 * Re-renders the machine-filled regions of an existing report from new observations and
 * leaves every other byte alone, so regenerating after another verification keeps the
 * author's narrative. Returns null when a region is missing: the caller then refuses, it
 * never guesses where a region belongs.
 */
export function refreshReportRegions(markdown: string, observations: Observations): string | null {
  const o = ObservationsSchema.parse(observations);
  const digest = observationsDigest(o);
  let text = markdown.replace(/\r\n/g, "\n");
  for (const name of REGION_NAMES) {
    const start = text.indexOf(`<!-- comforge:observed ${name} `);
    const end = text.indexOf(close(name));
    if (start === -1 || end === -1 || end < start) return null;
    text = text.slice(0, start) + region(name, o, digest) + text.slice(end + close(name).length);
  }
  return text;
}

export type ReportProblem =
  | { problem: "region-missing"; region: ReportRegion }
  | { problem: "region-edited"; region: ReportRegion }
  | { problem: "region-stale"; region: ReportRegion; digest: string }
  | { problem: "section-missing"; section: string }
  | { problem: "section-not-written"; section: string };

/**
 * Compares a report with the observations it claims to be generated from. Machine-filled
 * regions must be present, carry the observations' digest and match their rendering byte for
 * byte; every required narrative section must exist and no longer be the placeholder.
 * Narrative content itself is never judged.
 */
export function checkReport(
  markdown: string,
  observations: Observations,
  options: { type: IssueType },
): ReportProblem[] {
  const o = ObservationsSchema.parse(observations);
  const digest = observationsDigest(o);
  const text = markdown.replace(/\r\n/g, "\n");
  const problems: ReportProblem[] = [];
  for (const name of REGION_NAMES) {
    const start = text.indexOf(`<!-- comforge:observed ${name} `);
    const end = text.indexOf(close(name));
    if (start === -1 || end === -1 || end < start) {
      problems.push({ problem: "region-missing", region: name });
      continue;
    }
    const found = text.slice(start, end + close(name).length);
    const stated = /^<!-- comforge:observed \S+ ([0-9a-f]{64}) -->/.exec(found)?.[1];
    if (stated !== digest) {
      problems.push({ problem: "region-stale", region: name, digest: stated ?? "unreadable" });
      continue;
    }
    if (found !== region(name, o, digest))
      problems.push({ problem: "region-edited", region: name });
  }
  const headings = [...text.matchAll(/^## (.+)$/gm)].map((m) => ({
    title: (m[1] ?? "").trim(),
    at: (m.index ?? 0) + m[0].length,
  }));
  for (const section of narrativeSections(options.type)) {
    const index = headings.findIndex((h) => h.title === section.title);
    const heading = headings[index];
    if (!heading) {
      problems.push({ problem: "section-missing", section: section.key });
      continue;
    }
    const next = text.indexOf("\n## ", heading.at);
    const body = text.slice(heading.at, next === -1 ? undefined : next).trim();
    if (body === "" || body.includes(NARRATIVE_PLACEHOLDER))
      problems.push({ problem: "section-not-written", section: section.key });
  }
  return problems;
}

// --- manifest ---------------------------------------------------------------------------

const Entry = z.object({ path: REL_PATH, bytes: z.number().int().min(0), sha256: SHA256 }).strict();
export type ManifestEntry = z.infer<typeof Entry>;

/**
 * Binds a report and its artifacts to the candidate they are about. `candidate` is the
 * observed commit (the code); the report and this manifest are committed after it, and that
 * later commit is recorded by git, never inside the manifest, so nothing is self-referential.
 * A verifier names the commit whose blobs it compares with these entries. Every path is
 * relative to the repository root.
 */
export const ManifestSchema = z
  .object({
    schema: z.literal(MANIFEST_SCHEMA),
    subject: z
      .object({ ticket: z.string().min(1).max(100), phase: z.string().min(1).max(40).nullable() })
      .strict(),
    candidate: COMMIT,
    /** The issue type whose required sections the report was generated for, if generated. */
    reportType: z.enum(ISSUE_TYPES).nullable(),
    report: Entry,
    artifacts: z.array(Entry).max(500),
    /** The observations the report's machine-filled regions were rendered from, if any. */
    observations: z.object({ path: REL_PATH, digest: SHA256 }).strict().nullable(),
  })
  .strict();
export type EvidenceManifest = z.infer<typeof ManifestSchema>;

/** The first manifest shape (`schemaVersion: 1`): report path from the root, artifacts beside it. */
const LegacyEntry = z
  .object({ path: z.string().min(1).max(400), bytes: z.number().int().min(0), sha256: SHA256 })
  .passthrough();
const LegacyManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    ticketId: z.string().min(1).max(100),
    report: LegacyEntry,
    artifacts: z.array(LegacyEntry).max(500),
  })
  .passthrough();

const LEGACY_KNOWN = new Set([
  "schemaVersion",
  "ticketId",
  "classification",
  "phase",
  "report",
  "artifacts",
]);

export type ReadManifest =
  | { supported: true; version: 2; manifest: EvidenceManifest }
  | {
      supported: true;
      version: 1;
      ticket: string;
      report: ManifestEntry;
      /** Paths relative to the manifest's own directory. */
      artifacts: ManifestEntry[];
      /** Keys this reader does not interpret; reported, never trusted and never rewritten. */
      unrecognised: string[];
    }
  | { supported: false; reason: "not-an-object" | "unknown-version" | "malformed" };

const entryOf = (e: { path: string; bytes: number; sha256: string }): ManifestEntry => ({
  path: e.path,
  bytes: e.bytes,
  sha256: e.sha256,
});

/** Reads either manifest shape. An unreadable or unknown shape is reported, never guessed. */
export function readManifest(value: unknown): ReadManifest {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return { supported: false, reason: "not-an-object" };
  const record = value as Record<string, unknown>;
  if (record.schema === MANIFEST_SCHEMA) {
    const parsed = ManifestSchema.safeParse(value);
    return parsed.success
      ? { supported: true, version: 2, manifest: parsed.data }
      : { supported: false, reason: "malformed" };
  }
  if (record.schemaVersion === 1) {
    const parsed = LegacyManifestSchema.safeParse(value);
    if (!parsed.success) return { supported: false, reason: "malformed" };
    return {
      supported: true,
      version: 1,
      ticket: parsed.data.ticketId,
      report: entryOf(parsed.data.report),
      artifacts: parsed.data.artifacts.map(entryOf),
      unrecognised: Object.keys(record)
        .filter((k) => !LEGACY_KNOWN.has(k))
        .sort(),
    };
  }
  return { supported: false, reason: "unknown-version" };
}

export type ManifestProblem = {
  path: string;
  problem: "missing" | "bytes-mismatch" | "sha256-mismatch";
};

/**
 * Compares manifest entries with what the caller found at the same paths: `null` for a path
 * that does not exist there, else its size and SHA-256. The caller decides where "there"
 * is (the blobs of `manifest.commit`, or the working tree for a currentness check).
 */
export function verifyManifest(
  expected: readonly ManifestEntry[],
  found: ReadonlyMap<string, { bytes: number; sha256: string } | null>,
): ManifestProblem[] {
  const problems: ManifestProblem[] = [];
  for (const entry of expected) {
    const actual = found.get(entry.path) ?? null;
    if (actual === null) problems.push({ path: entry.path, problem: "missing" });
    else if (actual.sha256 !== entry.sha256)
      problems.push({ path: entry.path, problem: "sha256-mismatch" });
    else if (actual.bytes !== entry.bytes)
      problems.push({ path: entry.path, problem: "bytes-mismatch" });
  }
  return problems;
}

/** Entries in path order, so a manifest of the same files is the same bytes. */
export function buildManifest(input: {
  ticket: string;
  phase: string | null;
  candidate: string;
  reportType: IssueType | null;
  report: ManifestEntry;
  artifacts: readonly ManifestEntry[];
  observations: { path: string; digest: string } | null;
}): EvidenceManifest {
  return ManifestSchema.parse({
    schema: MANIFEST_SCHEMA,
    subject: { ticket: input.ticket, phase: input.phase },
    candidate: input.candidate,
    reportType: input.reportType,
    report: input.report,
    artifacts: [...input.artifacts].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    ),
    observations: input.observations,
  });
}

/** The manifest file's bytes: sorted keys, two-space indent, one trailing newline. */
export function serializeManifest(manifest: EvidenceManifest): string {
  return `${JSON.stringify(JSON.parse(canonicalJson(manifest)), null, 2)}\n`;
}
