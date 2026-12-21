import { createHash } from "node:crypto";
import { canonicalJson } from "@comforge/core";
/** The digest a pin is compared with: SHA-256 of the canonical JSON of a tool's input schema. */
export const toolSchemaDigest = (inputSchema) => createHash("sha256")
    .update(canonicalJson(inputSchema ?? null))
    .digest("hex");
const CLIENT_METHODS = new Set(["initialize", "ping", "tools/list", "tools/call"]);
export const PROXY_REFUSAL = -32_001;
export function createMcpProxy(policy, io) {
    const clock = io.now ?? (() => Date.now());
    // Calls forwarded to the server, by id, until their answer comes back.
    const calls = new Map();
    const allow = new Set(policy.allow);
    const admitted = new Set();
    const refused = new Map();
    const key = (id) => JSON.stringify(id ?? null);
    const refuse = (to, id, why) => to({
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: PROXY_REFUSAL, message: `refused by the repository's MCP policy: ${why}` },
    });
    // A single JSON-RPC 2.0 object, never a batch array or anything else (review of revision 2).
    const single = (raw) => raw && typeof raw === "object" && !Array.isArray(raw) && raw.jsonrpc === "2.0"
        ? raw
        : null;
    const validId = (id) => typeof id === "string" || typeof id === "number";
    // Listings in progress: a page with no cursor starts a fresh inventory.
    const pending = new Map();
    // The fresh listing being assembled across pages, then what it admits.
    let assembling = null;
    return {
        fromClient(raw) {
            const m = single(raw);
            // A batch, a response to a server request (all refused) or anything malformed: dropped.
            if (!m || typeof m.method !== "string")
                return;
            // Notifications (no id) carry no capability: forwarded.
            if (m.id === undefined) {
                if (m.method.startsWith("notifications/"))
                    io.toServer(m);
                return;
            }
            if (!validId(m.id))
                return;
            if (!CLIENT_METHODS.has(m.method))
                return refuse(io.toClient, m.id, `${m.method} is not allowed`);
            if (m.method === "initialize") {
                // The server is never told the client can sample, list roots or elicit.
                const params = (m.params ?? {});
                const { sampling: _s, roots: _r, elicitation: _e, ...rest } = params.capabilities ?? {};
                io.toServer({ ...m, params: { ...params, capabilities: rest } });
                return;
            }
            if (m.method === "tools/list") {
                const cursor = m.params?.cursor;
                pending.set(key(m.id), { fresh: cursor === undefined || cursor === null });
            }
            if (m.method === "tools/call") {
                const name = m.params?.name;
                if (typeof name !== "string" || !admitted.has(name)) {
                    io.observe?.({
                        tool: typeof name === "string" ? name.slice(0, 64) : "?",
                        outcome: "refused",
                        id: validId(m.id) ? m.id : null,
                    });
                    return refuse(io.toClient, m.id, `tool ${typeof name === "string" ? name.slice(0, 64) : "?"} is not admitted`);
                }
                calls.set(key(m.id), { tool: name, at: clock() });
            }
            io.toServer(m);
        },
        fromServer(raw) {
            const m = single(raw);
            if (!m)
                return;
            if (typeof m.method === "string") {
                // The server asks the client for something (sampling, roots, elicitation): refused.
                if (m.id !== undefined)
                    return refuse(io.toServer, m.id, `${m.method} is not allowed`);
                if (!m.method.startsWith("notifications/"))
                    return;
                // The tool list may have changed: nothing is callable until it is listed again.
                if (m.method === "notifications/tools/list_changed")
                    admitted.clear();
                io.toClient(m);
                return;
            }
            // A response: a valid id and exactly one of result and error.
            if (!validId(m.id) || "result" in m === "error" in m)
                return;
            const call = calls.get(key(m.id));
            if (call) {
                calls.delete(key(m.id));
                const failed = "error" in m || m.result?.isError === true;
                io.observe?.({
                    tool: call.tool,
                    outcome: failed ? "failed" : "succeeded",
                    ms: Math.max(0, clock() - call.at),
                    id: m.id,
                });
            }
            const listing = pending.get(key(m.id));
            if (!listing) {
                io.toClient(m);
                return;
            }
            pending.delete(key(m.id));
            if ("error" in m) {
                io.toClient(m);
                return;
            }
            const result = m.result;
            // A fresh listing replaces what was admitted; a later page adds to it.
            if (listing.fresh) {
                admitted.clear();
                assembling = new Set();
            }
            const seen = assembling ?? new Set();
            const names = (Array.isArray(result?.tools) ? result.tools : []).map((t) => t.name);
            const duplicate = new Set(names.filter((n, i) => typeof n === "string" && (names.indexOf(n) !== i || seen.has(n))));
            const tools = [];
            for (const t of Array.isArray(result?.tools) ? result.tools : []) {
                const tool = t;
                if (typeof tool.name !== "string")
                    continue;
                seen.add(tool.name);
                let why = null;
                if (!allow.has(tool.name))
                    why = "not-allowlisted";
                else if (duplicate.has(tool.name))
                    why = "listed-twice";
                else if (tool.annotations?.destructiveHint === true)
                    why = "destructive";
                else if (policy.pins?.[tool.name] &&
                    policy.pins[tool.name] !== toolSchemaDigest(tool.inputSchema))
                    why = "schema-changed";
                if (why) {
                    admitted.delete(tool.name);
                    if (allow.has(tool.name))
                        refused.set(tool.name, why);
                    continue;
                }
                admitted.add(tool.name);
                refused.delete(tool.name);
                tools.push(t);
            }
            assembling = seen;
            io.toClient({ ...m, result: { ...(result ?? {}), tools } });
        },
        inventory: () => ({
            admitted: [...admitted].sort(),
            refused: [...refused.entries()]
                .map(([tool, reason]) => ({ tool, reason }))
                .sort((a, b) => a.tool.localeCompare(b.tool)),
        }),
    };
}
