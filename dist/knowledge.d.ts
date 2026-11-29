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
import { type KnowledgeHost, type RepositoryBinding } from "./host.ts";
export declare const KNOWLEDGE_CONFIG_FILE = "comforge.knowledge.json";
export declare const KNOWLEDGE_CONFIG_SCHEMA = "comforge-knowledge-config/v1";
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
export declare function createCheckoutKnowledge(options: CheckoutKnowledgeOptions): Promise<CheckoutKnowledge | null>;
