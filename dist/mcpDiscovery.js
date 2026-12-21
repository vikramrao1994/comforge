import path from "node:path";
const ALIAS = /^[A-Za-z0-9_.-]{1,64}$/;
const SAFE_ARG = /^[A-Za-z0-9_@./:=+,~-]{0,200}$/;
const SECRETISH = /(token|secret|passw|bearer|api[-_]?key|auth|sk-|ghp_|gho_|github_pat_|xox[abp]-|AKIA)/i;
/** An argument shown as is only when it is plainly not a secret. */
export function shownArg(a) {
    if (typeof a !== "string" || !SAFE_ARG.test(a) || SECRETISH.test(a))
        return null;
    // A long run without separators reads like a key: hidden.
    if (/[A-Za-z0-9_-]{32,}/.test(a) && !a.includes("/"))
        return null;
    return a;
}
const hostOf = (url) => {
    if (typeof url !== "string")
        return null;
    try {
        return new URL(url).host || null;
    }
    catch {
        return null;
    }
};
/** Origin and path, when no part of the path reads like a secret (0.8.0, R5). */
export const policyUrl = (url) => {
    if (typeof url !== "string")
        return null;
    try {
        const u = new URL(url);
        if (u.username || u.password || (u.protocol !== "https:" && u.protocol !== "http:"))
            return null;
        const segments = u.pathname.split("/").filter(Boolean);
        if (segments.some((seg) => shownArg(decodeURIComponent(seg)) === null))
            return null;
        return `${u.origin}${u.pathname}`;
    }
    catch {
        return null;
    }
};
const namesOf = (env) => env && typeof env === "object" && !Array.isArray(env)
    ? Object.keys(env)
        .filter((k) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k))
        .sort()
    : [];
function fromClaude(entries) {
    if (!entries || typeof entries !== "object" || Array.isArray(entries))
        return [];
    return Object.entries(entries).map(([alias, s]) => {
        const type = typeof s?.type === "string" ? s.type : s?.url ? "http" : "stdio";
        return {
            alias,
            transport: type === "stdio" || type === "http" || type === "sse" ? type : "unknown",
            command: s?.command,
            args: s?.args,
            env: s?.env,
            url: s?.url,
            enabled: true,
        };
    });
}
function fromOpenCode(entries) {
    if (!entries || typeof entries !== "object" || Array.isArray(entries))
        return [];
    return Object.entries(entries).map(([alias, s]) => {
        const cmd = Array.isArray(s?.command) ? s.command : [];
        return {
            alias,
            transport: s?.type === "local" ? "stdio" : s?.type === "remote" ? "http" : "unknown",
            command: cmd[0],
            args: cmd.slice(1),
            env: s?.environment,
            url: s?.url,
            enabled: s?.enabled !== false,
        };
    });
}
/**
 * Codex's `[mcp_servers.<alias>]` tables, read line by line: strings, single-line string
 * arrays, `[mcp_servers.<alias>.env]` keys and inline `env = { … }` keys. Any other form
 * marks that entry unreadable rather than guessing at it.
 */
export function codexServers(toml) {
    const out = new Map();
    let current = null;
    let inEnv = false;
    const str = (v) => {
        const m = /^"((?:[^"\\]|\\.)*)"$/.exec(v) ?? /^'([^']*)'$/.exec(v);
        return m ? m[1].replace(/\\(["\\])/g, "$1") : null;
    };
    for (const raw of toml.split("\n")) {
        const lineText = raw.replace(/^\s+|\s+$/g, "");
        if (lineText === "" || lineText.startsWith("#"))
            continue;
        const header = /^\[\s*mcp_servers\s*\.\s*("?)([A-Za-z0-9_-]+)\1\s*(\.\s*env\s*)?\]$/.exec(lineText);
        if (header) {
            const alias = header[2];
            current = out.get(alias) ?? {
                alias,
                transport: "stdio",
                command: undefined,
                args: [],
                env: {},
                url: undefined,
                enabled: true,
            };
            out.set(alias, current);
            inEnv = Boolean(header[3]);
            continue;
        }
        if (lineText.startsWith("[")) {
            current = null;
            continue;
        }
        if (!current)
            continue;
        const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(lineText);
        if (!kv) {
            current.unreadable = true;
            continue;
        }
        const [, key, value] = kv;
        const v = value.replace(/\s+#.*$/, "");
        if (inEnv) {
            current.env[key] = true;
        }
        else if (key === "command" || key === "url") {
            const s = str(v);
            if (s === null)
                current.unreadable = true;
            else if (key === "command")
                current.command = s;
            else {
                current.url = s;
                current.transport = "http";
            }
        }
        else if (key === "args") {
            const m = /^\[(.*)\]$/.exec(v);
            const items = m ? (m[1].match(/"(?:[^"\\]|\\.)*"|'[^']*'/g) ?? []) : null;
            if (!items)
                current.unreadable = true;
            else
                current.args = items.map((i) => str(i));
        }
        else if (key === "env") {
            const m = /^\{(.*)\}$/.exec(v);
            if (!m)
                current.unreadable = true;
            else
                for (const k of m[1].matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*=/g))
                    current.env[k[1]] = true;
        }
        else if (key === "enabled") {
            current.enabled = v !== "false";
        }
    }
    return [...out.values()];
}
const shownPath = (host, file) => host.home && file.startsWith(`${host.home}/`) ? `~${file.slice(host.home.length)}` : file;
function collect(host, checkout) {
    const shown = (file) => shownPath(host, file);
    const unreadable = [];
    const json = (file) => {
        if (!host.exists(file))
            return undefined;
        const text = host.read(file);
        try {
            if (text === null)
                throw new Error("unreadable");
            return JSON.parse(text);
        }
        catch {
            unreadable.push(shown(file));
            return undefined;
        }
    };
    const found = [];
    const add = (client, scope, file, raws) => {
        for (const raw of raws)
            if (ALIAS.test(raw.alias))
                found.push({ client, scope, file, raw });
    };
    const userClaude = path.join(host.home, ".claude.json");
    const claude = json(userClaude);
    add("claude-code", "user", userClaude, fromClaude(claude?.mcpServers));
    add("claude-code", "local", userClaude, fromClaude(claude?.projects?.[checkout]?.mcpServers));
    const projectClaude = path.join(checkout, ".mcp.json");
    add("claude-code", "project", projectClaude, fromClaude(json(projectClaude)?.mcpServers));
    const codexFile = path.join(host.home, ".codex", "config.toml");
    if (host.exists(codexFile)) {
        const text = host.read(codexFile);
        if (text === null)
            unreadable.push(shown(codexFile));
        else
            add("codex", "user", codexFile, codexServers(text));
    }
    const userOpen = path.join(host.home, ".config", "opencode", "opencode.json");
    add("opencode", "user", userOpen, fromOpenCode(json(userOpen)?.mcp));
    const projectOpen = path.join(checkout, "opencode.json");
    add("opencode", "project", projectOpen, fromOpenCode(json(projectOpen)?.mcp));
    return { found, unreadable };
}
function resolver(host) {
    return (command) => {
        if (path.isAbsolute(command))
            return host.executable(command) ? command : null;
        if (command.includes("/"))
            return null;
        for (const dir of host.pathDirs) {
            const candidate = path.join(dir, command);
            if (path.isAbsolute(candidate) && host.executable(candidate))
                return candidate;
        }
        return null;
    };
}
/**
 * What an owner's handshake starts for one discovered server: its resolved command and its
 * arguments as written (hidden ones included: they go to the process, never into a report).
 * Null unless it is a stdio server whose command resolves.
 */
export function discoveredLaunch(host, checkout, which) {
    const hit = collect(host, checkout).found.find((f) => f.client === which.client && f.scope === which.scope && f.raw.alias === which.alias);
    if (!hit || hit.raw.unreadable || hit.raw.transport !== "stdio")
        return null;
    const command = typeof hit.raw.command === "string" ? resolver(host)(hit.raw.command) : null;
    const args = Array.isArray(hit.raw.args) ? hit.raw.args : [];
    if (!command || !args.every((a) => typeof a === "string"))
        return null;
    return { command, args: args };
}
/**
 * 0.8.0 (issue #206 R5): a discovered remote server's URL as a policy would name it (origin and
 * path), for the owner's handshake. Null unless it is a Streamable HTTP server whose URL can be
 * shown. Its client's headers (where a credential would be) are never read.
 */
export function discoveredRemote(host, checkout, which) {
    const hit = collect(host, checkout).found.find((f) => f.client === which.client && f.scope === which.scope && f.raw.alias === which.alias);
    return hit && !hit.raw.unreadable && hit.raw.transport === "http" ? policyUrl(hit.raw.url) : null;
}
/** Reads every client's MCP configuration for one repository checkout. */
export function discoverMcpServers(host, checkout, policy) {
    const shown = (file) => shownPath(host, file);
    const { found, unreadable } = collect(host, checkout);
    const resolve = resolver(host);
    const same = (p, resolved, args) => resolved === p.command &&
        args.length === p.args.length &&
        args.every((a, i) => a !== null && a === p.args[i]);
    const servers = found.map(({ client, scope, file, raw }) => {
        const command = typeof raw.command === "string" ? raw.command.slice(0, 512) : null;
        const args = Array.isArray(raw.args) ? raw.args.slice(0, 64).map(shownArg) : [];
        const resolvedCommand = command ? resolve(command) : null;
        const remoteUrl = raw.transport === "http" ? policyUrl(raw.url) : null;
        const compatibility = raw.unreadable
            ? { ok: false, reason: "unreadable-entry" }
            : client !== "claude-code"
                ? { ok: false, reason: "client-not-enforceable" }
                : raw.transport === "sse"
                    ? { ok: false, reason: "legacy-sse" }
                    : raw.transport === "http"
                        ? remoteUrl
                            ? { ok: true }
                            : { ok: false, reason: "hidden-url" }
                        : raw.transport !== "stdio"
                            ? { ok: false, reason: "not-stdio" }
                            : !resolvedCommand
                                ? { ok: false, reason: "command-not-found" }
                                : args.some((a) => a === null)
                                    ? { ok: false, reason: "hidden-arguments" }
                                    : { ok: true };
        return {
            client,
            scope,
            source: shown(file),
            alias: raw.alias,
            transport: raw.transport,
            command,
            resolvedCommand: resolvedCommand !== command ? resolvedCommand : null,
            args,
            envNames: namesOf(raw.env),
            host: raw.transport === "stdio" ? null : hostOf(raw.url),
            url: remoteUrl,
            enabled: raw.enabled,
            compatibility,
            inPolicy: policy.find((p) => same(p, resolvedCommand, args))?.id ?? null,
        };
    });
    return {
        schema: "comforge-mcp-discovery/v1",
        servers,
        unreadable,
        policy: policy.map((p) => ({
            alias: p.id,
            state: p.url ? "remote" : host.executable(p.command) ? "present" : "command-missing",
            differsFrom: servers
                .filter((s) => s.alias === p.id && s.inPolicy !== p.id && s.transport === "stdio")
                .map((s) => `${s.client}:${s.scope}`),
        })),
    };
}
