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
import {
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceNotFoundError,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import type { DispatchFeed } from "./host.ts";

export const DISPATCH_STATUS_TEMPLATE = "comforge://dispatch/{repository}/status";
export const DISPATCH_STATUS_SCHEMA = "comforge-dispatch-status/v1";
const URI = /^comforge:\/\/dispatch\/([a-z0-9][a-z0-9._-]{0,63})\/status$/;

export const statusUri = (repository: string) => `comforge://dispatch/${repository}/status`;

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

function body(repository: string, feed: DispatchFeed): string {
  let status: unknown;
  try {
    status = feed.status();
  } catch {
    // As for the tools: a feed's own error (it may name a host path) never reaches the client.
    throw new ProtocolError(ProtocolErrorCode.InternalError, "feed-unavailable");
  }
  const { repository: fullName, ...rest } =
    status && typeof status === "object" ? (status as Record<string, unknown>) : {};
  return JSON.stringify({
    schema: DISPATCH_STATUS_SCHEMA,
    ...rest,
    repository,
    ...(typeof fullName === "string" ? { fullName } : {}),
    reportedBy: "dispatcher",
  });
}

/** What a subscription watches: the feed's own version, or (without one) its status. */
function versionOf(feed: DispatchFeed): string {
  if (typeof feed.version === "function") return feed.version();
  return JSON.stringify(feed.status());
}

/**
 * Registers the resource, and the subscription handlers when asked. Returns a stop function.
 * With `subscribe`, it installs the server's `resources/subscribe` and `resources/unsubscribe`
 * handlers: on a host's own `McpServer` that already serves subscriptions, pass `subscribe:
 * false` and route this resource's URIs from the host's own handlers.
 */
export function registerDispatchResources(
  server: McpServer,
  options: DispatchResourceOptions,
): () => void {
  const served = new Set(options.repositories);
  const feed = (repository: string): DispatchFeed => {
    const f = served.has(repository) ? options.feedOf(repository) : null;
    if (!f) throw new ResourceNotFoundError(statusUri(repository));
    return f;
  };
  server.registerResource(
    "comforge-dispatch-status",
    new ResourceTemplate(DISPATCH_STATUS_TEMPLATE, {
      list: () => ({
        resources: [...served].map((r) => ({
          uri: statusUri(r),
          name: `dispatch-status-${r}`,
          title: `Dispatcher status: ${r}`,
          mimeType: "application/json",
        })),
      }),
    }),
    {
      title: "Dispatcher status",
      description:
        "A repository's local dispatcher as it reported itself: heartbeat freshness, job counts, retained events. Read-only.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const repository = String(variables.repository ?? "");
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: body(repository, feed(repository)),
          },
        ],
      };
    },
  );
  if (!options.subscribe) return () => {};

  const watched = new Map<string, string>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  const tick = () => {
    for (const [uri, last] of watched) {
      const repository = (uri.match(URI) as RegExpMatchArray)[1] as string;
      let now: string;
      try {
        now = versionOf(feed(repository));
      } catch {
        // No longer served, or unreadable: the client reads it and gets the error.
        now = "unavailable";
      }
      if (now === last) continue;
      watched.set(uri, now);
      server.server.sendResourceUpdated({ uri }).catch(() => {
        // The connection is gone: nothing left to tell.
        watched.clear();
        stop();
      });
    }
  };
  const repositoryOf = (uri: unknown): string => {
    const m = typeof uri === "string" ? uri.match(URI) : null;
    if (!m || !served.has(m[1] as string))
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, "no such dispatch resource");
    return m[1] as string;
  };
  server.server.setRequestHandler("resources/subscribe", async (request) => {
    const uri = request.params.uri;
    const repository = repositoryOf(uri);
    watched.set(uri, versionOf(feed(repository)));
    if (!timer) {
      timer = setInterval(tick, options.pollMs ?? 2_000);
      (timer as { unref?: () => void }).unref?.();
    }
    return {};
  });
  server.server.setRequestHandler("resources/unsubscribe", async (request) => {
    watched.delete(request.params.uri);
    if (watched.size === 0) stop();
    return {};
  });
  return stop;
}
