import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { safePath } from "./contracts.js";
import { maskText } from "./mask.js";
import { withheld } from "./snapshot.js";
/**
 * The read broker of a deep audit: three tools over one snapshot directory and nothing else. It is
 * the only tool source the audit agent has, so what is not here (a shell, a write, the network,
 * the repository, another path) does not exist for it. Every answer is bounded and secret-like
 * values are masked. Paths are checked as text and again after links are resolved.
 */
export const BROKER_SERVER = "snapshot";
export const BROKER_TOOLS = ["list_files", "read_file", "search_text"];
const LIMITS = { calls: 400, bytes: 6 * 1024 * 1024, answer: 48 * 1024, lines: 600, matches: 80 };
const TOOLS = [
    {
        name: "list_files",
        description: "Lists files of the snapshot under a directory prefix (default: all), sorted, 500 at a time.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            properties: {
                prefix: { type: "string", maxLength: 1024 },
                offset: { type: "integer", minimum: 0 },
            },
        },
    },
    {
        name: "read_file",
        description: "Reads lines of one text file, each prefixed with its line number and a tab.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["path"],
            properties: {
                path: { type: "string", maxLength: 1024 },
                startLine: { type: "integer", minimum: 1 },
                endLine: { type: "integer", minimum: 1 },
            },
        },
    },
    {
        name: "search_text",
        description: "Finds a literal string (not a pattern), case-insensitive, and answers with path:line:text.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["query"],
            properties: {
                query: { type: "string", minLength: 2, maxLength: 200 },
                prefix: { type: "string", maxLength: 1024 },
            },
        },
    },
];
export function createBroker(directory) {
    const root = realpathSync(directory);
    let calls = 0;
    let bytes = 0;
    let files = null;
    const all = () => {
        if (files)
            return files;
        const out = [];
        const visit = (rel) => {
            for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
                const p = rel === "" ? e.name : `${rel}/${e.name}`;
                if (e.isDirectory())
                    visit(p);
                else if (e.isFile() && !withheld(p))
                    out.push(p);
            }
        };
        visit("");
        files = out.sort();
        return files;
    };
    const text = (p) => {
        if (typeof p !== "string" || !safePath(p) || withheld(p))
            throw new Error("no such file");
        const file = path.join(root, ...p.split("/"));
        let real;
        try {
            if (!lstatSync(file).isFile())
                throw new Error("not a file");
            real = realpathSync(file);
        }
        catch {
            throw new Error("no such file");
        }
        if (!real.startsWith(root + path.sep))
            throw new Error("no such file");
        const b = readFileSync(real);
        if (b.subarray(0, 8192).includes(0))
            throw new Error("not a text file");
        // Masked whole, before any line is cut out of it.
        return maskText(b.toString("utf8"));
    };
    const under = (prefix) => {
        if (prefix === undefined || prefix === "" || prefix === ".")
            return all();
        if (typeof prefix !== "string" || !safePath(prefix.replace(/\/$/, "")))
            throw new Error("not a directory of the snapshot");
        const p = prefix.replace(/\/$/, "");
        return all().filter((f) => f === p || f.startsWith(`${p}/`));
    };
    const integer = (v, fallback) => Number.isSafeInteger(v) && v >= 0 ? v : fallback;
    function call(name, args) {
        if (++calls > LIMITS.calls)
            throw new Error("the audit's read limit is reached; answer now");
        let out;
        if (name === "list_files") {
            const list = under(args.prefix);
            const from = integer(args.offset, 0);
            const page = list.slice(from, from + 500);
            const more = list.length - from - page.length;
            out = `${page.join("\n")}${more > 0 ? `\n… ${more} more (offset ${from + 500})` : ""}`;
        }
        else if (name === "read_file") {
            const lines = text(args.path).split("\n");
            const start = Math.max(1, integer(args.startLine, 1));
            const end = Math.min(lines.length, integer(args.endLine, start + LIMITS.lines - 1), start + LIMITS.lines - 1);
            out = lines
                .slice(start - 1, end)
                .map((l, i) => `${start + i}\t${l.slice(0, 2000)}`)
                .join("\n");
            if (end < lines.length)
                out += `\n… the file has ${lines.length} lines`;
        }
        else if (name === "search_text") {
            const q = typeof args.query === "string" ? args.query.toLowerCase() : "";
            if (q.length < 2)
                throw new Error("a query of at least two characters");
            const hits = [];
            for (const f of under(args.prefix)) {
                if (hits.length >= LIMITS.matches)
                    break;
                let body;
                try {
                    body = text(f);
                }
                catch {
                    continue;
                }
                if (!body.toLowerCase().includes(q))
                    continue;
                for (const [i, l] of body.split("\n").entries()) {
                    if (!l.toLowerCase().includes(q))
                        continue;
                    hits.push(`${f}:${i + 1}:${l.trim().slice(0, 300)}`);
                    if (hits.length >= LIMITS.matches)
                        break;
                }
            }
            out = hits.length > 0 ? hits.join("\n") : "no match";
        }
        else
            throw new Error("no such tool");
        if (out.length > LIMITS.answer)
            out = `${out.slice(0, LIMITS.answer)}\n… cut; ask for less`;
        bytes += out.length;
        if (bytes > LIMITS.bytes)
            throw new Error("the audit's read limit is reached; answer now");
        return out;
    }
    /** One JSON-RPC message in, its answer out; null for a notification. */
    function handle(message) {
        const m = (message ?? {});
        if (m.id === undefined || m.id === null)
            return null;
        const answer = (result) => ({ jsonrpc: "2.0", id: m.id, result });
        const params = (m.params ?? {});
        switch (m.method) {
            case "initialize":
                return answer({
                    protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
                    capabilities: { tools: {} },
                    serverInfo: { name: "comforge-audit-snapshot", version: "1" },
                });
            case "ping":
                return answer({});
            case "tools/list":
                return answer({ tools: TOOLS });
            case "tools/call": {
                try {
                    const out = call(String(params.name ?? ""), (params.arguments ?? {}));
                    return answer({ content: [{ type: "text", text: out }] });
                }
                catch (error) {
                    return answer({
                        isError: true,
                        content: [{ type: "text", text: error instanceof Error ? error.message : "refused" }],
                    });
                }
            }
            default:
                return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "method not found" } };
        }
    }
    return { handle };
}
