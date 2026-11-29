import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  buildManifest,
  checkReport,
  gatesFromValidation,
  ISSUE_TYPES,
  type IssueType,
  type ManifestEntry,
  OBSERVATION_LIMITS,
  OBSERVATIONS_SCHEMA,
  type Observations,
  ObservationsSchema,
  observationsDigest,
  readManifest,
  refreshReportRegions,
  renderReportSkeleton,
  serializeManifest,
  verifyManifest,
} from "@comforge/core";
import type { ComforgeConfig } from "../config.ts";
import { type CommandContext, loadInitiative, requireCheckout } from "../context.ts";
import { EXIT, fail } from "../errors.ts";
import { childEnv, git, gitOk, type Runtime } from "../runtime.ts";
import type { InitiativeRecord } from "../state.ts";
import { PACKAGE_VERSION } from "./agent.ts";
import type { CommandResult } from "./lifecycle.ts";

/**
 * `comforge report`: machine facts in, an evidence-bound report out.
 *
 *   observe   the candidate's facts, from the lifecycle's own records and git (never typed)
 *   generate  a Markdown skeleton and its JSON twin from those facts; narrative is left blank
 *   manifest  SHA-256 of the report and its artifacts, bound to the observed candidate
 *   verify    committed bytes equal the manifest, machine regions equal the observations,
 *             every required section is written, and the code has not moved since
 *
 * Local file writes only, inside the initiative's checkout. Nothing here publishes, and a
 * report that verifies is not an approval: `deliver` remains a separate, authorized step.
 */

export const REPORT_ACTIONS = ["observe", "generate", "manifest", "verify"] as const;
export type ReportAction = (typeof REPORT_ACTIONS)[number];

interface Layout {
  /** Repository-relative. */
  report: string;
  directory: string;
  observations: string;
  manifest: string;
}

function relative(value: string, what: string): string {
  const p = value.replace(/\/+$/, "");
  if (
    !p ||
    p.startsWith("/") ||
    p.includes("\\") ||
    p.includes("\0") ||
    p.split("/").some((part) => part === ".." || part === "." || part === "")
  )
    fail("usage", `${what} must be a repository-relative path without '..'`, { value });
  return p;
}

/** Where an initiative's report and evidence live: under the configured `evidence.reportDir`. */
function layoutOf(
  trusted: ComforgeConfig,
  record: Pick<InitiativeRecord, "ticket" | "phase">,
  overrides: { report?: string; dir?: string },
): Layout {
  const root = trusted.evidence.reportDir.replace(/\/+$/, "");
  const directory = overrides.dir
    ? relative(overrides.dir, "--dir")
    : `${root}/evidence/${record.ticket}${record.phase ? `/phase-${record.phase}` : ""}`;
  return {
    report: overrides.report
      ? relative(overrides.report, "--report")
      : `${root}/${record.ticket}-report.md`,
    directory,
    observations: `${directory}/observations.json`,
    manifest: `${directory}/manifest.json`,
  };
}

/** Write beside the target, then rename: a reader sees the old file or the new one. */
function writeAtomic(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const staged = `${file}.${process.pid}.tmp`;
  writeFileSync(staged, text);
  renameSync(staged, file);
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

function entryOfFile(root: string, rel: string): ManifestEntry {
  const bytes = readFileSync(path.join(root, rel));
  return { path: rel, bytes: bytes.byteLength, sha256: sha256(bytes) };
}

/** A blob's exact bytes at a commit, or null when the path does not exist there. */
function blobAt(rt: Runtime, cwd: string, commit: string, rel: string): Buffer | null {
  const r = spawnSync("git", ["cat-file", "blob", `${commit}:${rel}`], {
    cwd,
    env: { ...childEnv(rt.env), GIT_TERMINAL_PROMPT: "0" } as NodeJS.ProcessEnv,
    maxBuffer: 256 * 1024 * 1024,
  });
  return r.status === 0 ? r.stdout : null;
}

function foundAt(
  rt: Runtime,
  cwd: string,
  commit: string,
  paths: readonly string[],
): Map<string, { bytes: number; sha256: string } | null> {
  return new Map(
    paths.map((p) => {
      const blob = blobAt(rt, cwd, commit, p);
      return [p, blob ? { bytes: blob.byteLength, sha256: sha256(blob) } : null];
    }),
  );
}

function changedFiles(rt: Runtime, checkout: string, base: string, head: string) {
  const kinds = new Map<string, Observations["changed"]["files"][number]["change"]>();
  const status = git(rt, checkout, ["diff", "--name-status", "--no-renames", "-z", base, head]);
  const tokens = status.split("\0").filter(Boolean);
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const code = (tokens[i] as string)[0];
    kinds.set(
      tokens[i + 1] as string,
      code === "A" ? "added" : code === "M" ? "modified" : code === "D" ? "deleted" : "other",
    );
  }
  const files: Observations["changed"]["files"] = [];
  let additions = 0;
  let deletions = 0;
  const numstat = git(rt, checkout, ["diff", "--numstat", "--no-renames", "-z", base, head]);
  for (const record of numstat.split("\0").filter(Boolean)) {
    const [added, removed, ...rest] = record.split("\t");
    const file = rest.join("\t");
    const a = added === "-" ? null : Number(added);
    const d = removed === "-" ? null : Number(removed);
    additions += a ?? 0;
    deletions += d ?? 0;
    files.push({ path: file, change: kinds.get(file) ?? "other", additions: a, deletions: d });
  }
  files.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
  return {
    files: files.slice(0, OBSERVATION_LIMITS.changedFiles),
    count: files.length,
    additions,
    deletions,
    truncated: files.length > OBSERVATION_LIMITS.changedFiles,
  };
}

function observe(
  ctx: CommandContext,
  record: InitiativeRecord,
  trusted: ComforgeConfig,
  checkout: string,
): Observations {
  const head = git(ctx.rt, checkout, ["rev-parse", "HEAD"]);
  const tree = git(ctx.rt, checkout, ["rev-parse", "HEAD^{tree}"]);
  const validation = record.validations.filter((v) => v.commit === head).at(-1) ?? null;
  const observed: Observations["validation"] = validation
    ? {
        status: validation.status,
        at: validation.at,
        snapshot: validation.snapshot === true,
        policy: validation.policy === "host" ? "host" : "configuration",
        commands: validation.commands.slice(0, OBSERVATION_LIMITS.commands),
        summary: validation.summary
          ? {
              path: validation.summary.path,
              sha256: validation.summary.sha256,
              bytes: validation.summary.bytes,
            }
          : null,
        reason: validation.reason ?? null,
      }
    : null;
  return ObservationsSchema.parse({
    schema: OBSERVATIONS_SCHEMA,
    repository: `${trusted.repository.owner}/${trusted.repository.name}`,
    ticket: record.ticket,
    initiative: record.operationId,
    issueNumber: record.specification?.issueNumber ?? null,
    specification: {
      digest: record.specification?.digest ?? null,
      // `start` refuses an initiative whose issue does not carry this digest.
      digestVerified: record.specification ? true : null,
    },
    base: { commit: record.base.sha },
    candidate: { commit: head, tree },
    changed: changedFiles(ctx.rt, checkout, record.base.sha, head),
    validation: observed,
    gates: gatesFromValidation(observed),
    generatedBy: { tool: "@comforge/cli", version: PACKAGE_VERSION },
  } satisfies Observations);
}

function readObservations(checkout: string, layout: Layout): Observations {
  const file = path.join(checkout, layout.observations);
  if (!existsSync(file))
    fail("evidence-missing", "no observations are recorded; run comforge report observe first", {
      path: layout.observations,
    });
  const parsed = ObservationsSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success)
    return fail("evidence-missing", "the observations file is not a valid record", {
      path: layout.observations,
    });
  return parsed.data;
}

const serializeObservations = (o: Observations): string => `${JSON.stringify(o, null, 2)}\n`;

function issueType(value: string | undefined): IssueType {
  if (!value || !(ISSUE_TYPES as readonly string[]).includes(value))
    fail("usage", `--type is one of ${ISSUE_TYPES.join(", ")}`);
  return value as IssueType;
}

export interface ReportOptions {
  action: ReportAction;
  id?: string;
  /** generate, verify: the issue type whose sections the report must fill. */
  type?: string;
  /** generate: the report's title. */
  title?: string;
  /** Repository-relative overrides of the default layout. */
  report?: string;
  dir?: string;
  /** verify: a manifest path, to verify any manifest (either version) without an initiative. */
  manifest?: string;
  /** verify --manifest: the commit whose blobs are compared; default the manifest's last commit. */
  commit?: string;
}

export async function report(ctx: CommandContext, options: ReportOptions): Promise<CommandResult> {
  if (options.action === "verify" && options.manifest) return verifyAnyManifest(ctx, options);
  if (!options.id) fail("usage", `comforge report ${options.action} needs an initiative id`);
  const { record, trusted } = await loadInitiative(ctx, options.id as string);
  const checkout = requireCheckout(record);
  const layout = layoutOf(trusted, record, options);
  const { rt } = ctx;

  if (options.action === "observe") {
    const dirty = git(rt, checkout, ["status", "--porcelain", "--untracked-files=no"]);
    if (dirty)
      fail("dirty-checkout", "commit tracked changes first; observations are of a commit", {
        changes: dirty.split("\n").slice(0, 20),
      });
    const observations = observe(ctx, record, trusted, checkout);
    writeAtomic(path.join(checkout, layout.observations), serializeObservations(observations));
    return {
      result: {
        action: "observe",
        wrote: layout.observations,
        digest: observationsDigest(observations),
        candidate: observations.candidate,
        validation: observations.validation?.status ?? "NOT_RUN",
        gates: observations.gates,
        changed: { count: observations.changed.count, truncated: observations.changed.truncated },
        next: `comforge report generate ${record.operationId} --type TYPE --title TITLE`,
      },
    };
  }

  if (options.action === "generate") {
    const type = issueType(options.type);
    const observations = readObservations(checkout, layout);
    const file = path.join(checkout, layout.report);
    let text: string;
    let mode: "created" | "refreshed";
    if (existsSync(file)) {
      // An existing report keeps its narrative: only the machine-filled regions are replaced.
      const refreshed = refreshReportRegions(readFileSync(file, "utf8"), observations);
      if (refreshed === null)
        return fail(
          "would-overwrite",
          "the existing report has no comforge:observed regions; it was not generated here and is left untouched",
          { path: layout.report },
        );
      text = refreshed;
      mode = "refreshed";
    } else {
      if (!options.title) fail("usage", "--title is required for a new report");
      text = renderReportSkeleton(observations, { type, title: options.title as string });
      mode = "created";
    }
    writeAtomic(file, text);
    return {
      result: {
        action: "generate",
        mode,
        wrote: layout.report,
        type,
        observations: { path: layout.observations, digest: observationsDigest(observations) },
        problems: checkReport(text, observations, { type }),
        next: "write the narrative sections, then: comforge report manifest",
      },
    };
  }

  if (options.action === "manifest") {
    const observations = existsSync(path.join(checkout, layout.observations))
      ? readObservations(checkout, layout)
      : null;
    if (!existsSync(path.join(checkout, layout.report)))
      fail("evidence-missing", "the report does not exist", { path: layout.report });
    const directory = path.join(checkout, layout.directory);
    const artifacts = (existsSync(directory) ? readdirSync(directory, { withFileTypes: true }) : [])
      .filter((e) => e.isFile() && e.name !== "manifest.json" && !e.name.endsWith(".tmp"))
      .map((e) => entryOfFile(checkout, `${layout.directory}/${e.name}`));
    const manifest = buildManifest({
      ticket: record.ticket,
      phase: record.phase,
      candidate: observations?.candidate.commit ?? git(rt, checkout, ["rev-parse", "HEAD"]),
      reportType: options.type ? issueType(options.type) : null,
      report: entryOfFile(checkout, layout.report),
      artifacts,
      observations: observations
        ? { path: layout.observations, digest: observationsDigest(observations) }
        : null,
    });
    writeAtomic(path.join(checkout, layout.manifest), serializeManifest(manifest));
    return {
      result: {
        action: "manifest",
        wrote: layout.manifest,
        candidate: manifest.candidate,
        report: manifest.report,
        artifacts: manifest.artifacts.length,
        next: "commit the report and evidence, verify, then: comforge report verify",
      },
    };
  }

  // verify: the committed report, evidence and manifest of this initiative, at HEAD.
  const head = git(rt, checkout, ["rev-parse", "HEAD"]);
  const blob = blobAt(rt, checkout, head, layout.manifest);
  if (!blob)
    return fail("evidence-missing", "no manifest is committed at HEAD", { path: layout.manifest });
  const read = readManifest(JSON.parse(blob.toString("utf8")));
  if (!read.supported || read.version !== 2)
    return fail("evidence-missing", "the committed manifest is not a version 2 manifest", {
      path: layout.manifest,
      ...(read.supported ? { version: read.version } : { reason: read.reason }),
    });
  const { manifest } = read;
  const problems: Record<string, unknown>[] = [];
  if (manifest.subject.ticket !== record.ticket || manifest.subject.phase !== record.phase)
    problems.push({ problem: "subject-mismatch", subject: manifest.subject });
  const entries = [manifest.report, ...manifest.artifacts];
  for (const p of verifyManifest(
    entries,
    foundAt(
      rt,
      checkout,
      head,
      entries.map((e) => e.path),
    ),
  ))
    problems.push(p);

  // The facts describe `candidate`. They still describe HEAD only when nothing but the report
  // and its evidence changed after it.
  const ancestor = gitOk(rt, checkout, ["merge-base", "--is-ancestor", manifest.candidate, head]);
  if (!ancestor)
    problems.push({ problem: "candidate-not-an-ancestor", candidate: manifest.candidate });
  else {
    const later = git(rt, checkout, ["diff", "--name-only", "-z", manifest.candidate, head])
      .split("\0")
      .filter(Boolean)
      .filter((p) => p !== layout.report && !p.startsWith(`${layout.directory}/`));
    if (later.length > 0)
      problems.push({ problem: "changed-after-observation", paths: later.slice(0, 20) });
  }

  let observations: Observations | null = null;
  if (manifest.observations) {
    const raw = blobAt(rt, checkout, head, manifest.observations.path);
    const parsed = raw ? ObservationsSchema.safeParse(JSON.parse(raw.toString("utf8"))) : null;
    if (!parsed?.success) problems.push({ problem: "observations-unreadable" });
    else if (observationsDigest(parsed.data) !== manifest.observations.digest)
      problems.push({ problem: "observations-digest-mismatch" });
    else if (parsed.data.candidate.commit !== manifest.candidate)
      problems.push({ problem: "observations-candidate-mismatch" });
    else observations = parsed.data;
  }
  const type = options.type ? issueType(options.type) : manifest.reportType;
  if (observations) {
    // A manifest made without --type cannot say which sections the report owes; that is a
    // problem, never a silent pass.
    if (!type) problems.push({ problem: "report-type-missing" });
    else {
      const text = blobAt(rt, checkout, head, manifest.report.path);
      if (text)
        for (const p of checkReport(text.toString("utf8"), observations, { type }))
          problems.push(p);
    }
    if (observations.validation?.status !== "PASS")
      problems.push({
        problem: "candidate-not-validated",
        validation: observations.validation?.status ?? "NOT_RUN",
      });
    // The committed observations are only a copy. The lifecycle's own record of the candidate
    // must say the same, so an edited copy that claims a pass is refused here.
    const recorded = record.validations.filter((v) => v.commit === manifest.candidate).at(-1);
    const stated = observations.validation;
    if (!recorded) {
      if (stated) problems.push({ problem: "observations-not-in-ledger" });
    } else if (
      !stated ||
      recorded.status !== stated.status ||
      recorded.tree !== observations.candidate.tree ||
      JSON.stringify(recorded.commands.map((c) => [c.name, c.exitStatus, c.timedOut])) !==
        JSON.stringify(stated.commands.map((c) => [c.name, c.exitStatus, c.timedOut]))
    )
      problems.push({ problem: "observations-contradict-ledger", recorded: recorded.status });
  } else if (manifest.observations === null) {
    problems.push({ problem: "no-observations" });
  }
  return {
    result: {
      action: "verify",
      verified: problems.length === 0,
      head,
      candidate: manifest.candidate,
      manifest: layout.manifest,
      report: manifest.report.path,
      artifacts: manifest.artifacts.length,
      problems,
      notice:
        "A verified report says its bytes and machine-filled facts are intact. It is not an approval.",
    },
    ...(problems.length === 0 ? {} : { exit: EXIT.refused }),
  };
}

/**
 * Verifies any manifest, of either version, against the blobs of one commit, and says
 * whether the report is still the hashed one at HEAD. Reads only; a version 1 manifest is
 * never rewritten, and keys this reader does not know are reported as unrecognised.
 */
function verifyAnyManifest(ctx: CommandContext, options: ReportOptions): CommandResult {
  const { rt, repo } = ctx;
  const manifestPath = relative(options.manifest as string, "--manifest");
  const head = git(rt, repo.root, ["rev-parse", "HEAD"]);
  const commit =
    options.commit ?? git(rt, repo.root, ["log", "-1", "--format=%H", "--", manifestPath]) ?? "";
  if (!/^[0-9a-f]{40}$/.test(commit))
    return fail("not-found", "no commit carries this manifest", { path: manifestPath });
  const blob = blobAt(rt, repo.root, commit, manifestPath);
  if (!blob)
    return fail("not-found", "the manifest does not exist at that commit", {
      path: manifestPath,
      commit,
    });
  let value: unknown;
  try {
    value = JSON.parse(blob.toString("utf8"));
  } catch {
    value = null;
  }
  const read = readManifest(value);
  if (!read.supported)
    return {
      result: {
        action: "verify",
        verified: false,
        supported: false,
        reason: read.reason,
        manifest: manifestPath,
        commit,
      },
      exit: EXIT.refused,
    };
  const directory = path.posix.dirname(manifestPath);
  const reportEntry = read.version === 2 ? read.manifest.report : read.report;
  const artifacts =
    read.version === 2
      ? read.manifest.artifacts
      : read.artifacts.map((a) => ({ ...a, path: `${directory}/${a.path}` }));
  const entries = [reportEntry, ...artifacts];
  const paths = entries.map((e) => e.path);
  const problems = verifyManifest(entries, foundAt(rt, repo.root, commit, paths));
  const atHead = verifyManifest([reportEntry], foundAt(rt, repo.root, head, [reportEntry.path]));
  return {
    result: {
      action: "verify",
      verified: problems.length === 0,
      supported: true,
      version: read.version,
      manifest: manifestPath,
      commit,
      report: reportEntry.path,
      artifacts: artifacts.length,
      problems,
      ...(read.version === 1 ? { unrecognised: read.unrecognised } : {}),
      /** `superseded`: the report was edited after this manifest hashed it. */
      current: atHead.length === 0 ? "current" : "superseded",
      head,
    },
    ...(problems.length === 0 ? {} : { exit: EXIT.refused }),
  };
}
