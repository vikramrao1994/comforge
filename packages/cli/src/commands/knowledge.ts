import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readWorkingConfig } from "../config.ts";
import { CliError, EXIT, fail } from "../errors.ts";
import { canonical } from "../json.ts";
import { locateRepository } from "../repository.ts";
import type { Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";

/**
 * `comforge knowledge`: the repository's committed documents, indexed and searchable.
 *
 * The index lives in `@comforge/knowledge`, an optional package. The CLI does not depend on
 * it: it is loaded here, on first use, through a specifier no bundler follows, so every other
 * command starts without it, without a SQLite driver and without any provider. When it is
 * not installed these commands say so and name the install line; nothing else changes.
 *
 * Local reads of git and Markdown, and writes of the derived index file only. Search
 * results are untrusted evidence, never instructions and never an authorization.
 */

export const KNOWLEDGE_ACTIONS = ["index", "search", "get", "status", "bundle"] as const;
export type KnowledgeAction = (typeof KNOWLEDGE_ACTIONS)[number];

export const KNOWLEDGE_CONFIG_FILE = "comforge.knowledge.json";
export const KNOWLEDGE_CONFIG_SCHEMA = "comforge-knowledge-config/v1";
const PACKAGE = "@comforge/knowledge";

/** The parts of the optional package used here, typed locally so nothing is imported statically. */
interface KnowledgeService {
  search(input: Record<string, unknown>): Record<string, unknown>;
  get(input: Record<string, unknown>): Record<string, unknown>;
  status(): Record<string, unknown>;
  refresh(): Record<string, unknown>;
  rebuild(): Record<string, unknown>;
  close(): void;
  readonly policyDigest: string;
}
interface KnowledgeModule {
  KNOWLEDGE_VERSION: string;
  DEFAULT_POLICY: unknown;
  parsePolicy(value: unknown): unknown;
  createKnowledgeService(options: Record<string, unknown>): KnowledgeService;
}
interface BundleModule {
  buildKnowledgeBundle(options: Record<string, unknown>): Record<string, unknown>;
}
interface RuntimeModule {
  runtimeSqlite(): Promise<unknown>;
}

async function load<T>(subpath: string): Promise<T> {
  const specifier = `${PACKAGE}${subpath}`;
  try {
    return (await import(specifier)) as T;
  } catch (error) {
    const code = (error as { code?: string }).code ?? "";
    if (/MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED/.test(code) || !code)
      return fail(
        "usage",
        `${PACKAGE} is not installed. It is optional: npm install --save-exact ${PACKAGE} (or: bun add --exact ${PACKAGE})`,
        { reason: "knowledge-not-installed", package: PACKAGE },
      );
    throw error;
  }
}

function readPolicy(root: string, knowledge: KnowledgeModule): { policy: unknown; source: string } {
  const file = path.join(root, KNOWLEDGE_CONFIG_FILE);
  if (!existsSync(file)) return { policy: knowledge.DEFAULT_POLICY, source: "default" };
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fail("config-invalid", `${KNOWLEDGE_CONFIG_FILE} is not JSON`);
  }
  const record = value as { schema?: unknown; policy?: unknown } | null;
  if (!record || typeof record !== "object" || record.schema !== KNOWLEDGE_CONFIG_SCHEMA)
    return fail(
      "config-invalid",
      `${KNOWLEDGE_CONFIG_FILE} must have schema ${KNOWLEDGE_CONFIG_SCHEMA}`,
    );
  const unknown = Object.keys(record).filter((k) => !["$schema", "schema", "policy"].includes(k));
  if (unknown.length > 0)
    fail("config-invalid", `${KNOWLEDGE_CONFIG_FILE} has unknown keys`, { keys: unknown });
  if (record.policy === undefined) return { policy: knowledge.DEFAULT_POLICY, source: "default" };
  try {
    return { policy: knowledge.parsePolicy(record.policy), source: KNOWLEDGE_CONFIG_FILE };
  } catch (error) {
    return fail("config-invalid", error instanceof Error ? error.message : "invalid policy");
  }
}

/** Refusals of the knowledge package, mapped onto the CLI's own codes; the reason is kept. */
function refuse(error: unknown): never {
  if (error instanceof CliError) throw error;
  const e = error as { name?: string; code?: string; message?: string };
  if (e?.name === "KnowledgeError")
    return fail(
      e.code === "index-stale" ? "stale" : e.code === "index-busy" ? "conflict" : "io",
      e.message ?? "the knowledge index refused the request",
      { reason: e.code },
    );
  if (e?.name === "ZodError") return fail("usage", "the request does not match the contract", {});
  if (e?.name === "GitUnavailableError") return fail("git-failed", e.message ?? "git failed", {});
  throw error;
}

const list = (value: string | undefined): string[] | undefined =>
  value === undefined
    ? undefined
    : value
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);

const int = (value: string | undefined, what: string): number | undefined => {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) fail("usage", `${what} must be a positive integer`);
  return n;
};

export interface KnowledgeOptions {
  action: KnowledgeAction;
  rebuild?: boolean;
  allowStale?: boolean;
  query?: string;
  ticket?: string;
  docType?: string;
  domain?: string;
  pathPrefix?: string;
  archive?: boolean;
  limit?: string;
  sectionsPerDocument?: string;
  path?: string;
  section?: string;
  mode?: "outline" | "full";
  maxBytes?: string;
  /** `get`: the digest of the answer the caller holds; an identical answer returns a marker. */
  known?: string;
  revision?: string;
  out?: string;
}

export async function knowledge(rt: Runtime, options: KnowledgeOptions): Promise<CommandResult> {
  const repo = locateRepository(rt);
  const main = await load<KnowledgeModule>("");
  const { policy, source } = readPolicy(repo.root, main);
  const sqlite = await (await load<RuntimeModule>("/runtime")).runtimeSqlite().catch(refuse);

  if (options.action === "bundle") {
    if (!options.revision || !options.out)
      fail("usage", "knowledge bundle --revision SHA --out FILE");
    const config = readWorkingConfig(repo.root);
    const bundle = await load<BundleModule>("/bundle");
    try {
      const descriptor = bundle.buildKnowledgeBundle({
        root: repo.root,
        repository: `${config.repository.owner}/${config.repository.name}`,
        revision: options.revision,
        policy,
        sqlite,
        outFile: path.resolve(rt.cwd, options.out as string),
      });
      return { result: { action: "bundle", policy: source, descriptor } };
    } catch (error) {
      return refuse(error);
    }
  }

  let service: KnowledgeService;
  try {
    service = main.createKnowledgeService({
      startDir: repo.root,
      sqlite,
      policy,
      embedder: null,
      allowStale: options.allowStale === true,
    });
  } catch (error) {
    return refuse(error);
  }
  try {
    switch (options.action) {
      case "index":
        return {
          result: {
            action: "index",
            policy: source,
            policyDigest: service.policyDigest,
            ...(options.rebuild ? service.rebuild() : service.refresh()),
          },
        };
      case "status":
        return {
          result: { ...service.status(), policy: source, policyDigest: service.policyDigest },
        };
      case "search": {
        const output = service.search({
          query: options.query ?? "",
          ...(options.ticket ? { ticket: options.ticket } : {}),
          ...(options.docType ? { docType: list(options.docType) } : {}),
          ...(options.domain ? { domain: list(options.domain) } : {}),
          ...(options.pathPrefix ? { pathPrefix: options.pathPrefix } : {}),
          ...(options.archive ? { includeArchive: true } : {}),
          ...(options.limit ? { limit: int(options.limit, "--limit") } : {}),
          ...(options.sectionsPerDocument
            ? { sectionsPerDocument: int(options.sectionsPerDocument, "--sections-per-document") }
            : {}),
        });
        return { result: output };
      }
      case "get": {
        if ((options.path ? 1 : 0) + (options.ticket ? 1 : 0) !== 1)
          fail("usage", "knowledge get needs exactly one of --path or --ticket");
        const output = service.get({
          ...(options.path ? { path: options.path } : { ticket: options.ticket }),
          mode: options.section ? "sections" : (options.mode ?? "outline"),
          ...(options.section ? { sections: [options.section] } : {}),
          ...(options.maxBytes ? { maxBytes: int(options.maxBytes, "--max-bytes") } : {}),
        });
        if (options.known !== undefined && !/^[0-9a-f]{64}$/.test(options.known))
          fail("usage", "--known takes the digest of an earlier knowledge get");
        // The digest covers the answer without its freshness, as in comforge_knowledge_get: the
        // answer is read in full first, and an unchanged one comes back as a marker carrying the
        // current freshness. A digest shortens an answer the caller holds; it replaces nothing.
        const { freshness, ...content } = output;
        const digest = createHash("sha256").update(canonical(content)).digest("hex");
        if (options.known === digest && output.status === "ok")
          return { result: { kind: "get", status: "ok", unchanged: true, digest, freshness } };
        return {
          result: { ...output, digest },
          ...(output.status === "not_found" ? { exit: EXIT.refused } : {}),
        };
      }
    }
  } catch (error) {
    return refuse(error);
  } finally {
    service.close();
  }
}
