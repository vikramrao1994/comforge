/**
 * Knowledge for checkout-backed repositories, through the optional `@comforge/knowledge`
 * package. This package does not depend on it: it is loaded here, once, through a specifier
 * no bundler follows. When it is not installed there is no knowledge host, and the knowledge
 * tools are not listed.
 *
 * One index per repository, in that repository's own checkout, under the corpus policy
 * committed at its trusted base branch (`comforge.knowledge.json`), never the working tree's
 * copy and never a caller's. Lexical retrieval only: no embedder, no provider, no network.
 */
import type { Runtime } from "@comforge/cli";
import {
  type KnowledgeHost,
  type KnowledgeSource,
  type RepositoryBinding,
  trustedConfig,
} from "./host.ts";
import { MCP_CODES, ToolRefusal } from "./results.ts";

const PACKAGE = "@comforge/knowledge";
export const KNOWLEDGE_CONFIG_FILE = "comforge.knowledge.json";
export const KNOWLEDGE_CONFIG_SCHEMA = "comforge-knowledge-config/v1";

/** The parts of the optional package used here, typed locally so nothing is imported statically. */
interface ClosableSource extends KnowledgeSource {
  close(): void;
}
interface KnowledgeModule {
  DEFAULT_POLICY: unknown;
  parsePolicy(value: unknown): unknown;
  createKnowledgeService(options: Record<string, unknown>): unknown;
  serviceSource(service: unknown): ClosableSource;
}
interface RuntimeModule {
  runtimeSqlite(): Promise<unknown>;
}

async function load<T>(subpath: string): Promise<T | null> {
  const specifier = `${PACKAGE}${subpath}`;
  try {
    return (await import(specifier)) as T;
  } catch (error) {
    const code = (error as { code?: string }).code ?? "";
    if (/MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED/.test(code) || !code)
      return null;
    throw error;
  }
}

export interface CheckoutKnowledge extends KnowledgeHost {
  /** Closes every index this host opened. */
  close(): void;
}

export interface CheckoutKnowledgeOptions {
  repositories: readonly RepositoryBinding[];
  /** The host's runtime for a repository, used for local git reads of the trusted policy. */
  runtime(binding: RepositoryBinding): Runtime;
}

/**
 * A knowledge host over the given checkouts, or null when `@comforge/knowledge` is not
 * installed. Every principal allowed a repository may search it; a host that needs a narrower
 * rule wraps `source`.
 */
export async function createCheckoutKnowledge(
  options: CheckoutKnowledgeOptions,
): Promise<CheckoutKnowledge | null> {
  const main = await load<KnowledgeModule>("");
  const runtime = main ? await load<RuntimeModule>("/runtime") : null;
  if (!main || !runtime || typeof main.serviceSource !== "function") return null;
  const sqlite = await runtime.runtimeSqlite();

  const unavailable = (binding: RepositoryBinding, reason: string) =>
    new ToolRefusal("index-unavailable", MCP_CODES["index-unavailable"], 3, {
      repository: binding.id,
      reason,
    });

  /** The trusted policy as text ("" for the default), so a changed policy reopens the index. */
  const policyText = (binding: RepositoryBinding): string => {
    const rt = options.runtime(binding);
    const config = trustedConfig(rt, binding);
    const base = `refs/remotes/${config.repository.remote}/${config.repository.baseBranch}`;
    const git = (...args: string[]) =>
      rt.run("git", args, { cwd: binding.root, timeoutMs: 15_000 });
    const shown = git("show", `${base}:${KNOWLEDGE_CONFIG_FILE}`);
    if (shown.status === 0) return shown.stdout;
    if (git("rev-parse", "--verify", "--quiet", `${base}^{commit}`).status !== 0)
      throw unavailable(binding, "base-unavailable");
    return "";
  };
  const parse = (binding: RepositoryBinding, text: string): unknown => {
    if (text === "") return main.DEFAULT_POLICY;
    try {
      const record = JSON.parse(text) as { schema?: unknown; policy?: unknown } | null;
      if (!record || typeof record !== "object" || record.schema !== KNOWLEDGE_CONFIG_SCHEMA)
        throw new Error("schema");
      if (Object.keys(record).some((k) => !["$schema", "schema", "policy"].includes(k)))
        throw new Error("keys");
      return record.policy === undefined ? main.DEFAULT_POLICY : main.parsePolicy(record.policy);
    } catch {
      throw unavailable(binding, "policy-invalid");
    }
  };

  const open = new Map<string, { text: string; source: ClosableSource }>();
  const current = (binding: RepositoryBinding): ClosableSource => {
    const text = policyText(binding);
    const held = open.get(binding.id);
    if (held && held.text === text) return held.source;
    held?.source.close();
    open.delete(binding.id);
    const source = main.serviceSource(
      main.createKnowledgeService({
        startDir: binding.root,
        sqlite,
        policy: parse(binding, text),
        embedder: null,
      }),
    );
    open.set(binding.id, { text, source });
    return source;
  };

  const sources = new Map<string, KnowledgeSource>();
  for (const binding of options.repositories)
    sources.set(binding.id, {
      search: async (input) => current(binding).search(input),
      get: async (input) => current(binding).get(input),
      status: async () => current(binding).status(),
    });

  return {
    source: (repository) => sources.get(repository.id),
    close() {
      for (const held of open.values()) held.source.close();
      open.clear();
    },
  };
}
