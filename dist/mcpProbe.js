import { toolSchemaDigest } from "./mcpProxy.js";
import { openRemoteSession, RemoteMcpError } from "./mcpRemote.js";
export const PROBE_MAX_TOOLS = 200;
const NAME = /^[A-Za-z0-9_.:-]{1,64}$/;
const text = (v, max = 64) => typeof v === "string" && v.length > 0 ? v.replace(/[^\x20-\x7e]/g, "").slice(0, max) : null;
const hint = (v) => (typeof v === "boolean" ? v : null);
export function probeResult(initialize, list, failure) {
    const info = initialize
        ?.result?.serverInfo;
    const raw = list?.result?.tools;
    const tools = Array.isArray(raw) ? raw : [];
    const kept = tools
        .filter((t) => typeof t?.name === "string" &&
        NAME.test(t.name))
        .slice(0, PROBE_MAX_TOOLS)
        .map((t) => ({
        name: t.name,
        readOnlyHint: hint(t.annotations?.readOnlyHint),
        destructiveHint: hint(t.annotations?.destructiveHint),
        pin: toolSchemaDigest(t.inputSchema),
    }));
    const listed = failure === null && Array.isArray(raw);
    return {
        schema: "comforge-mcp-probe/v1",
        ok: listed,
        server: { name: text(info?.name), version: text(info?.version, 32) },
        tools: kept,
        failure: failure ?? (listed ? null : "protocol"),
        truncated: tools.length > PROBE_MAX_TOOLS,
    };
}
/**
 * 0.8.0 (issue #206 R5): the owner's handshake with a remote server, made by the dispatcher as
 * its broker would: initialize and tools/list, under a deadline. The credential is used, never
 * returned; a refusal names its reason only.
 */
export async function probeRemote(server, env, timeoutMs, io = {}) {
    const answers = new Map();
    try {
        const session = await openRemoteSession({
            server,
            env,
            timeoutMs,
            ...io,
            onMessage: (m) => answers.set(m.id, m),
        });
        await session.send({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
                protocolVersion: "2025-06-18",
                capabilities: {},
                clientInfo: { name: "comforge-dispatch-probe", version: "1" },
            },
        });
        await session.send({ jsonrpc: "2.0", method: "notifications/initialized" });
        await session.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
        await session.close();
        return probeResult(answers.get(1), answers.get(2), null);
    }
    catch (e) {
        const reason = e instanceof RemoteMcpError ? e.reason : "http-error";
        return probeResult(undefined, undefined, reason === "timeout" ? "timeout" : `remote:${reason}`);
    }
}
