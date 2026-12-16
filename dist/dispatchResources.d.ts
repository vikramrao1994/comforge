/**
 * 0.18.0: each served repository's dispatcher status as an MCP resource,
 * `comforge://dispatch/{repository}/status`, and where the transport can carry it, a resource
 * subscription: the server watches the feed and sends `notifications/resources/updated` when
 * the stored events or the heartbeat change.
 *
 * Subscriptions are offered on stdio only. Over this server's stateless Streamable HTTP there
 * is no connection to send a notification on, so the capability is not advertised there and a
 * client polls `comforge_dispatch_events` with its cursor instead. Either way the resource is
 * read-only: it describes what the dispatcher reported, and nothing a client sends reaches it.
 */
import { type McpServer } from "@modelcontextprotocol/server";
import type { DispatchFeed } from "./host.ts";
export declare const DISPATCH_STATUS_TEMPLATE = "comforge://dispatch/{repository}/status";
export declare const DISPATCH_STATUS_SCHEMA = "comforge-dispatch-status/v1";
export declare const statusUri: (repository: string) => string;
export interface DispatchResourceOptions {
    /** The repository ids this principal has a feed for. */
    repositories: readonly string[];
    /** The feed of one of them, checked again on every read; null when it is no longer served. */
    feedOf(repository: string): DispatchFeed | null;
    /** Offer `resources/subscribe` (stdio only). */
    subscribe: boolean;
    /** How often a subscribed feed is checked for changes. Default 2 s. */
    pollMs?: number;
}
/**
 * Registers the resource, and the subscription handlers when asked. Returns a stop function.
 * With `subscribe`, it installs the server's `resources/subscribe` and `resources/unsubscribe`
 * handlers: on a host's own `McpServer` that already serves subscriptions, pass `subscribe:
 * false` and route this resource's URIs from the host's own handlers.
 */
export declare function registerDispatchResources(server: McpServer, options: DispatchResourceOptions): () => void;
