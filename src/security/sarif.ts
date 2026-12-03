/**
 * SARIF 2.1.0 import: the subset this engine reads, validated before use.
 *
 * Only rule id, level, message text and the first physical location are read. Snippets, code
 * flows, fixes and properties are ignored, so a scanner that echoes source (or a secret) into
 * those fields cannot leak it through a report. Message text is redacted and bounded.
 */
import { z } from "zod";
import { isSafeRelativePath } from "../paths.ts";
import { safeValue } from "./redact.ts";

const MAX_RESULTS = 5_000;

const Location = z
  .object({
    physicalLocation: z
      .object({
        artifactLocation: z
          .object({ uri: z.string().max(4096).optional() })
          .loose()
          .optional(),
        region: z
          .object({ startLine: z.number().int().min(0).optional() })
          .loose()
          .optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

const Result = z
  .object({
    ruleId: z.string().max(512).optional(),
    level: z.enum(["none", "note", "warning", "error"]).optional(),
    message: z.object({ text: z.string().max(100_000).optional() }).loose(),
    locations: z.array(Location).max(1000).optional(),
  })
  .loose();

const Run = z
  .object({
    tool: z
      .object({
        driver: z
          .object({
            name: z.string().min(1).max(256),
            version: z.string().max(128).optional(),
            semanticVersion: z.string().max(128).optional(),
          })
          .loose(),
      })
      .loose(),
    results: z.array(Result).optional(),
  })
  .loose();

const Sarif = z.object({ version: z.literal("2.1.0"), runs: z.array(Run).min(1).max(64) }).loose();

export interface SarifResult {
  readonly tool: string;
  readonly ruleId: string;
  readonly level: "none" | "note" | "warning" | "error";
  readonly message: string;
  readonly path?: string;
  readonly line?: number;
}

export interface ParsedSarif {
  readonly tools: { readonly name: string; readonly version?: string }[];
  readonly results: SarifResult[];
  /** Results past the bound; a truncated report is never complete. */
  readonly truncated: number;
  /** Locations that did not resolve to a contained project-relative path. */
  readonly outsideRoot: number;
}

export class SarifError extends Error {}

/**
 * Normalizes a SARIF artifact URI to a project-relative path. `roots` are absolute directories
 * the scanner was pointed at (their prefix is removed). Anything else outside is `undefined`.
 */
export function normalizeUri(uri: string, roots: readonly string[]): string | undefined {
  let p = uri;
  if (p.startsWith("file://")) {
    try {
      p = decodeURIComponent(new URL(p).pathname);
    } catch {
      return undefined;
    }
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(p)) return undefined;
  else {
    try {
      p = decodeURIComponent(p);
    } catch {
      return undefined;
    }
  }
  for (const root of roots) {
    const r = root.endsWith("/") ? root : `${root}/`;
    if (p.startsWith(r)) {
      p = p.slice(r.length);
      break;
    }
  }
  while (p.startsWith("./")) p = p.slice(2);
  return isSafeRelativePath(p) ? p : undefined;
}

/** Removes the scanned directories from message text, so no host path reaches a report. */
function stripRoots(text: string, roots: readonly string[]): string {
  let out = text;
  for (const root of [...roots].sort((a, b) => b.length - a.length)) {
    const r = root.endsWith("/") ? root : `${root}/`;
    out = out.split(r).join("");
    out = out.split(root).join(".");
  }
  return out;
}

export function parseSarif(text: string, roots: readonly string[] = []): ParsedSarif {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new SarifError(`not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = Sarif.safeParse(raw);
  if (!parsed.success)
    throw new SarifError(
      `not a SARIF 2.1.0 log: ${parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")}`,
    );
  const results: SarifResult[] = [];
  let truncated = 0;
  let outsideRoot = 0;
  const tools = parsed.data.runs.map((r) => ({
    name: r.tool.driver.name,
    ...((r.tool.driver.version ?? r.tool.driver.semanticVersion) && {
      version: (r.tool.driver.version ?? r.tool.driver.semanticVersion) as string,
    }),
  }));
  for (const run of parsed.data.runs)
    for (const r of run.results ?? []) {
      if (results.length >= MAX_RESULTS) {
        truncated++;
        continue;
      }
      const loc = r.locations?.[0]?.physicalLocation;
      const uri = loc?.artifactLocation?.uri;
      const path = uri === undefined ? undefined : normalizeUri(uri, roots);
      if (uri !== undefined && path === undefined) outsideRoot++;
      const line = loc?.region?.startLine;
      results.push({
        tool: run.tool.driver.name,
        ruleId: r.ruleId ?? "unknown",
        // SARIF's default level is "warning".
        level: r.level ?? "warning",
        message: safeValue(stripRoots(r.message.text ?? "", roots), 400),
        ...(path !== undefined && { path }),
        ...(line !== undefined && line > 0 && { line }),
      });
    }
  return { tools, results, truncated, outsideRoot };
}
