/**
 * The agent configuration formats the agent rules read besides Claude Code's: which file is
 * which client's, and the parsers for them. Codex: `.codex/config.toml` (TOML, read by the strict
 * reader) and `.codex/hooks.json` (the same JSON hook shape as Claude Code). OpenCode:
 * `opencode.json(c)` and `.opencode/opencode.json(c)` (JSON with comments), and the plugin source
 * files under `.opencode/plugins/` (code that OpenCode loads without asking).
 */
import { parseToml } from "../toml.js";
import { isRecord, Unparseable } from "./types.js";
export function agentFormat(path) {
    if (/(?:^|\/)\.codex\/config\.toml$/.test(path))
        return "codex-config";
    if (/(?:^|\/)\.codex\/hooks\.json$/.test(path))
        return "codex-hooks";
    if (/(?:^|\/)opencode\.jsonc?$/.test(path))
        return "opencode";
    if (/(?:^|\/)\.opencode\/plugins?\//.test(path))
        return "opencode-plugin";
    return "claude";
}
/**
 * JSON with comments and trailing commas, as OpenCode reads it. The CLI's installer carries the
 * same small reader: the packages share no runtime dependency.
 */
export function parseJsoncObject(text, what) {
    /** The index of the next character that is neither white space nor inside a comment. */
    const next = (from) => {
        let j = from;
        for (;;) {
            while (j < text.length && /\s/.test(text[j]))
                j++;
            if (text.startsWith("//", j))
                while (j < text.length && text[j] !== "\n")
                    j++;
            else if (text.startsWith("/*", j)) {
                const e = text.indexOf("*/", j + 2);
                if (e < 0)
                    return text.length;
                j = e + 2;
            }
            else
                return j;
        }
    };
    let out = "";
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '"') {
            let j = i + 1;
            while (j < text.length && text[j] !== '"')
                j += text[j] === "\\" ? 2 : 1;
            if (j >= text.length)
                throw new Unparseable(`${what} has an unterminated string`);
            out += text.slice(i, j + 1);
            i = j;
        }
        else if (c === "/" && text[i + 1] === "/") {
            while (i < text.length && text[i] !== "\n")
                i++;
            out += "\n";
        }
        else if (c === "/" && text[i + 1] === "*") {
            const j = text.indexOf("*/", i + 2);
            if (j < 0)
                throw new Unparseable(`${what} has an unterminated comment`);
            i = j + 1;
            out += " ";
        }
        else if (c === ",") {
            // A trailing comma, outside strings only.
            const n = text[next(i + 1)];
            if (n !== "}" && n !== "]")
                out += c;
        }
        else
            out += c;
    }
    let value;
    try {
        value = JSON.parse(out);
    }
    catch (error) {
        throw new Unparseable(`${what} is not valid JSON or JSONC (${error instanceof Error ? error.message : String(error)})`);
    }
    if (!isRecord(value))
        throw new Unparseable(`${what} is not a JSON object`);
    return value;
}
export function parseCodexConfig(text, what) {
    return parseToml(text, what);
}
/** MCP server entries of a Codex or OpenCode configuration, normalized to the shared shape. */
export function agentMcpEntries(path, text) {
    const format = agentFormat(path);
    if (format === "codex-config") {
        const doc = parseCodexConfig(text, path);
        const servers = isRecord(doc.mcp_servers) ? doc.mcp_servers : {};
        return Object.entries(servers)
            .filter(([, v]) => isRecord(v))
            .map(([name, v]) => {
            const s = v;
            return {
                name,
                entry: {
                    ...s,
                    // Codex names headers http_headers; the shared check reads headers and env.
                    ...(isRecord(s.http_headers) ? { headers: s.http_headers } : {}),
                },
            };
        });
    }
    if (format === "opencode") {
        const doc = parseJsoncObject(text, path);
        const mcp = isRecord(doc.mcp) ? doc.mcp : {};
        // OpenCode 2: mcp.servers.<name>; OpenCode 1 (still read): mcp.<name>.
        const table = isRecord(mcp.servers)
            ? mcp.servers
            : Object.fromEntries(Object.entries(mcp).filter(([k]) => k !== "timeout"));
        return Object.entries(table)
            .filter(([, v]) => isRecord(v))
            .map(([name, v]) => {
            const s = v;
            const argv = Array.isArray(s.command)
                ? s.command.filter((x) => typeof x === "string")
                : [];
            return {
                name,
                entry: {
                    ...s,
                    ...(argv.length > 0 ? { command: argv[0], args: argv.slice(1) } : {}),
                    ...(isRecord(s.environment) ? { env: s.environment } : {}),
                },
            };
        });
    }
    return null;
}
