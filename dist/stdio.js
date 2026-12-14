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
import { serveStdio as serveSdkStdio, } from "@modelcontextprotocol/server/stdio";
import { createComforgeMcpServer } from "./server.js";
import { stopTasks } from "./tasks.js";
/**
 * Serves comforge on stdio. Before 0.16.0 this resolved to the SDK v1 `McpServer`; it now
 * resolves to a handle whose `close()` is the member a host used (see the upgrade notes in
 * docs/reference/mcp.md). The options are validated before anything is read from stdin.
 */
export async function serveStdio(options) {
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
            if (tasks)
                await stopTasks(tasks);
        },
    };
}
