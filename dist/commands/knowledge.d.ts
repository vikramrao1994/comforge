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
export declare const KNOWLEDGE_ACTIONS: readonly ["index", "search", "get", "status", "bundle"];
export type KnowledgeAction = (typeof KNOWLEDGE_ACTIONS)[number];
export declare const KNOWLEDGE_CONFIG_FILE = "comforge.knowledge.json";
export declare const KNOWLEDGE_CONFIG_SCHEMA = "comforge-knowledge-config/v1";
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
export declare function knowledge(rt: Runtime, options: KnowledgeOptions): Promise<CommandResult>;
