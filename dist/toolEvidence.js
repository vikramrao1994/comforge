export const TOOL_EVIDENCE_MAX_LINES = 2000;
const OUTCOMES = new Set(["succeeded", "failed", "refused"]);
const NAME = /^[A-Za-z0-9_.:-]{1,64}$/;
/** Builds the evidence for one attempt from the proxy's record (null: no record was written). */
export function toolEvidence(policy, record) {
    const servers = policy.mcp.servers;
    if (servers.length === 0)
        return null;
    const enforced = policy.mcp.enforcement === "enforced";
    const observed = new Map(servers
        .filter((s) => enforced && s.mode === "proxied")
        .map((s) => [s.id, new Map()]));
    let discarded = 0;
    const lines = (record ?? "").split("\n").filter((l) => l.trim().length > 0);
    const truncated = lines.length > TOOL_EVIDENCE_MAX_LINES;
    for (const line of lines.slice(0, TOOL_EVIDENCE_MAX_LINES)) {
        let m;
        try {
            m = JSON.parse(line);
        }
        catch {
            discarded += 1;
            continue;
        }
        const r = m;
        const tools = typeof r.server === "string" ? observed.get(r.server) : undefined;
        const allowed = servers.find((s) => s.id === r.server)?.tools ?? [];
        if (r.schema !== "comforge-mcp-call/v1" ||
            !tools ||
            typeof r.tool !== "string" ||
            !NAME.test(r.tool) ||
            typeof r.outcome !== "string" ||
            !OUTCOMES.has(r.outcome) ||
            // The proxy forwards only allowlisted tools: a carried call to any other tool is forged.
            (r.outcome !== "refused" && !allowed.includes(r.tool))) {
            discarded += 1;
            continue;
        }
        const use = tools.get(r.tool) ?? { tool: r.tool, succeeded: 0, failed: 0, refused: 0 };
        use[r.outcome] += 1;
        tools.set(r.tool, use);
    }
    return {
        schema: "comforge-tool-evidence/v1",
        method: "proxy-file",
        assurance: "agent-writable",
        servers: servers.map((s) => {
            const tools = observed.get(s.id);
            return {
                server: s.id,
                coverage: tools ? "observed" : "unobserved",
                authorized: [...s.tools],
                used: tools ? [...tools.values()].sort((a, b) => a.tool.localeCompare(b.tool)) : [],
            };
        }),
        discarded,
        truncated,
    };
}
export function toolStatus(server, tool) {
    if (server.coverage === "unobserved")
        return "unobserved";
    const use = server.used.find((u) => u.tool === tool);
    if (!use)
        return "not-used";
    if (use.succeeded > 0)
        return "succeeded";
    if (use.failed > 0)
        return "failed";
    return "denied";
}
/**
 * 0.8.0 (issue #206 R5): the evidence of one attempt from its broker's records. Every record is
 * a call the broker carried or refused; only the policy's own servers and tools are counted.
 */
export function brokerEvidence(input) {
    const servers = input.policy.mcp.servers;
    if (servers.length === 0)
        return null;
    const enforced = input.policy.mcp.enforcement === "enforced";
    const used = new Map();
    let discarded = 0;
    for (const r of input.records) {
        const server = servers.find((s) => s.id === r.server);
        // A record of another attempt, or of a server this policy does not hold, is not this one's.
        if (r.attempt !== input.attempt || !server || !NAME.test(r.tool)) {
            discarded += 1;
            continue;
        }
        const tools = used.get(r.server) ?? new Map();
        const u = tools.get(r.tool) ?? { tool: r.tool, succeeded: 0, failed: 0, refused: 0 };
        if (r.outcome === "interrupted")
            u.interrupted = (u.interrupted ?? 0) + 1;
        else
            u[r.outcome] += 1;
        tools.set(r.tool, u);
        used.set(r.server, tools);
    }
    return {
        schema: "comforge-tool-evidence/v1",
        method: "broker",
        assurance: input.assurance,
        attempt: input.attempt,
        policy: input.policy.digest,
        refusedSessions: input.refusedSessions,
        servers: servers.map((s) => {
            const brokered = enforced && s.mode === "proxied";
            return {
                server: s.id,
                coverage: brokered ? "observed" : "unobserved",
                authorized: [...s.tools],
                used: brokered
                    ? [...(used.get(s.id)?.values() ?? [])].sort((a, b) => a.tool.localeCompare(b.tool))
                    : [],
            };
        }),
        discarded,
        truncated: input.truncated === true,
    };
}
export function toolUseSummary(ev, head = null) {
    const calls = { succeeded: 0, failed: 0, refused: 0, interrupted: 0 };
    const servers = ev.servers.map((s) => ({
        server: s.server,
        coverage: s.coverage,
        tools: [...new Set([...s.authorized, ...s.used.map((u) => u.tool)])].map((tool) => {
            const u = s.used.find((x) => x.tool === tool);
            const row = {
                succeeded: u?.succeeded ?? 0,
                failed: u?.failed ?? 0,
                refused: u?.refused ?? 0,
                interrupted: u?.interrupted ?? 0,
            };
            calls.succeeded += row.succeeded;
            calls.failed += row.failed;
            calls.refused += row.refused;
            calls.interrupted += row.interrupted;
            const status = s.coverage === "observed" &&
                !u?.succeeded &&
                !u?.failed &&
                !u?.refused &&
                row.interrupted > 0
                ? "interrupted"
                : toolStatus(s, tool);
            return { tool, status, ...row };
        }),
    }));
    const observed = ev.servers.filter((s) => s.coverage === "observed").length;
    return {
        schema: "comforge-tool-use-summary/v1",
        attempt: ev.attempt ?? null,
        head,
        policy: ev.policy ?? null,
        method: ev.method ?? "proxy-file",
        assurance: ev.assurance ?? "agent-writable",
        coverage: observed === 0 ? "none" : observed === ev.servers.length ? "full" : "partial",
        calls,
        servers,
        discarded: ev.discarded,
        refusedSessions: ev.refusedSessions ?? 0,
    };
}
const ASSURANCE_WORDS = {
    protected: "protected record",
    "same-user": "same-user record, not tamper-resistant",
    "agent-writable": "agent-writable telemetry",
};
/** One bounded, redacted line for a completion report (at most `max` characters). */
export function toolUseLine(s, max = 600) {
    const parts = s.servers.map((sv) => sv.coverage === "unobserved"
        ? `${sv.server}: not observed`
        : `${sv.server}: ${sv.tools
            .filter((t) => t.succeeded + t.failed + t.refused + t.interrupted > 0)
            .map((t) => `${t.tool} ${[t.succeeded && `${t.succeeded} ok`, t.failed && `${t.failed} failed`, t.refused && `${t.refused} refused`, t.interrupted && `${t.interrupted} interrupted`].filter(Boolean).join("/")}`)
            .join(", ") || "no tool called"}`);
    const line = `Tool use (dispatcher ${s.method === "broker" ? "broker" : "proxy file"}, ${ASSURANCE_WORDS[s.assurance]}, attempt ${s.attempt ?? "?"}${s.head ? ` at ${s.head.slice(0, 12)}` : ""}): ${parts.join("; ")}. A successful call does not mean its answer was right.`;
    return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}
