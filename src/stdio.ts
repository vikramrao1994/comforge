/**
 * Local stdio: the trust boundary is the local user. The process that launched the server
 * (an editor or agent on the same machine) is the principal the operator configured; there
 * is no authentication, so the operator chooses the profiles and repositories at launch.
 * Repository commands run in the server's own process environment, as the CLI would.
 *
 * 0.16.0: served by the SDK's era-aware stdio entry. The connection's opening decides its
 * protocol era once: a 2026-07-28 client (no `initialize`, a per-request `_meta` envelope) and a
 * 2025-era client (`initialize`) get the same server, built for the same principal.
 */

import {
  type ServeStdioOptions,
  serveStdio as serveSdkStdio,
} from "@modelcontextprotocol/server/stdio";
import type { AppsOptions } from "./apps.ts";
import type { Principal, Toolset } from "./contracts.ts";
import type { DispatchHost, HostServices, KnowledgeHost, RepositoryBinding } from "./host.ts";
import { createComforgeMcpServer } from "./server.ts";
import { stopTasks, type TaskHost } from "./tasks.ts";

export interface StdioOptions {
  repositories: readonly RepositoryBinding[];
  host: HostServices;
  /** See ComforgeMcpOptions.knowledge. */
  knowledge?: KnowledgeHost;
  /** See ComforgeMcpOptions.dispatch. */
  dispatch?: DispatchHost;
  principal: Principal;
  compactDiscovery?: boolean;
  textContent?: "full" | "summary";
  /** See ComforgeMcpOptions.toolset. */
  toolset?: Toolset;
  /** See ComforgeMcpOptions.trackerReads. */
  trackerReads?: { available: true } | { available: false; reason: string };
  /** See ComforgeMcpOptions.discoveryCacheTtlMs. */
  discoveryCacheTtlMs?: number;
  /** See ComforgeMcpOptions.tasks. */
  tasks?: TaskHost;
  /** See ComforgeMcpOptions.apps. */
  apps?: AppsOptions;
  /**
   * 0.16.0: whether a 2025-era opening (`initialize`) is served (default) or refused with the
   * unsupported-protocol-version error, keeping the connection open for a 2026-07-28 opening.
   */
  legacy?: "serve" | "reject";
  /** For tests and embedding: a stdio-shaped transport to serve instead of the process's own. */
  transport?: ServeStdioOptions["transport"];
}

/**
 * A running stdio server: `close()` ends the connection and its server, and stops the tasks this
 * process runs (they become `failed` with `task-stopped`, stored before it resolves).
 */
export interface StdioServing {
  close(): Promise<void>;
}

/**
 * Serves comforge on stdio. Before 0.16.0 this resolved to the SDK v1 `McpServer`; it now
 * resolves to a handle whose `close()` is the member a host used (see the upgrade notes in
 * docs/reference/mcp.md). The options are validated before anything is read from stdin.
 */
export async function serveStdio(options: StdioOptions): Promise<StdioServing> {
  const { legacy, transport, ...serverOptions } = options;
  if (legacy !== undefined && legacy !== "serve" && legacy !== "reject")
    throw new Error('legacy must be "serve" or "reject"');
  // `transport` here is a stdio-shaped transport object; the server kind is always stdio.
  if (transport !== undefined && (transport === null || typeof transport !== "object"))
    throw new Error("transport must be a stdio-shaped transport object (the server kind is stdio)");
  const build = () => createComforgeMcpServer({ ...serverOptions, transport: "stdio" });
  // A misconfiguration fails the launch, not the client's first request.
  await build().close();
  const serving = serveSdkStdio(build, {
    legacy: legacy ?? "serve",
    ...(transport ? { transport } : {}),
  });
  const tasks = serverOptions.tasks;
  return {
    close: async () => {
      await serving.close();
      if (tasks) await stopTasks(tasks);
    },
  };
}
