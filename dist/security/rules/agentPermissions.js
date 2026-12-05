/**
 * `agent-permissions`: coding-agent permission and hook configuration, compared structurally.
 *
 * - Claude Code settings (`.claude/settings.json` and its local variant): `permissions.allow|deny|
 *   ask`, `defaultMode`, `additionalDirectories`, `hooks`, `disableAllHooks`,
 *   `enableAllProjectMcpServers`, `enabledMcpjsonServers`, and the keys that run a command or move
 *   the agent's traffic (`apiKeyHelper`, `statusLine`, `awsAuthRefresh`, `awsCredentialExport`,
 *   `otelHeadersHelper`, `fileSuggestion`, `env`).
 * - Codex: `.codex/hooks.json` (hooks, Claude's shape) and `.codex/config.toml`: `sandbox_mode`
 *   and `approval_policy` (ranked), inline `hooks`, `features.hooks = false`,
 *   `sandbox_workspace_write.writable_roots` and `network_access`, `notify` (runs a command) and
 *   `shell_environment_policy.set`.
 * - OpenCode: `opencode.json(c)` and `.opencode/opencode.json(c)`: `permissions` (OpenCode 2 rules)
 *   or `permission` (OpenCode 1), `policies` (deny), `plugins`/`plugin` (each is code OpenCode
 *   loads); and every file under `.opencode/plugins/` (a plugin's source: added, removed or
 *   changed is a hook added or removed).
 *
 * Keys a reader does not model are not interpreted; a change to them is only visible to a
 * `protected-path` rule.
 */
import { createHash } from "node:crypto";
import { safeValue } from "../redact.js";
import { agentFormat, parseCodexConfig, parseJsoncObject } from "./agentFormats.js";
import { isRecord, lineOf, listDelta, parseJsonObject, strings, } from "./types.js";
/** More permissive to the right; an unknown mode ranks as the most permissive. */
const MODE_RANK = {
    plan: 0,
    default: 1,
    acceptEdits: 2,
    dontAsk: 3,
    auto: 3,
    bypassPermissions: 4,
};
/** Codex: unset means the user's or the default setting. */
const MODE_RANKS = {
    defaultMode: MODE_RANK,
    sandbox_mode: { "read-only": 0, "workspace-write": 1, "danger-full-access": 4 },
    approval_policy: { untrusted: 0, "on-request": 1, granular: 1, "on-failure": 2, never: 4 },
};
const normalize = (p) => p.replace(/\s+/g, " ").trim();
const COMMAND_KEYS = [
    "apiKeyHelper",
    "statusLine",
    "awsAuthRefresh",
    "awsCredentialExport",
    "otelHeadersHelper",
    "fileSuggestion",
];
const EMPTY = {
    allow: [],
    deny: [],
    ask: [],
    modes: new Map(),
    directories: [],
    hooks: [],
    hookFields: new Map(),
    disableAllHooks: false,
    allMcp: false,
    enabledMcp: [],
    commands: new Map(),
    env: new Map(),
};
/** `event matcher: command` for each hook in a Claude-shaped `hooks` table (Codex shares it). */
function hookLines(hooksTable) {
    const lines = [];
    const fields = new Map();
    if (isRecord(hooksTable))
        for (const [event, matchers] of Object.entries(hooksTable)) {
            // Codex keeps a user's review records under hooks.state; they are not hooks.
            if (event === "state")
                continue;
            for (const m of Array.isArray(matchers) ? matchers : []) {
                if (!isRecord(m))
                    continue;
                const matcher = typeof m.matcher === "string" ? m.matcher : "*";
                for (const h of Array.isArray(m.hooks) ? m.hooks : [])
                    if (isRecord(h)) {
                        const line = `${event} ${matcher}: ${String(h.command ?? h.type ?? "")}`;
                        lines.push(line);
                        const { command: _c, ...rest } = h;
                        fields.set(line, JSON.stringify(Object.fromEntries(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)))));
                    }
            }
        }
    return { lines, fields };
}
function readClaude(path, text) {
    const doc = parseJsonObject(text, path);
    const perms = isRecord(doc.permissions) ? doc.permissions : {};
    return {
        allow: strings(perms.allow).map(normalize),
        deny: strings(perms.deny).map(normalize),
        ask: strings(perms.ask).map(normalize),
        modes: new Map(typeof perms.defaultMode === "string" ? [["defaultMode", perms.defaultMode]] : []),
        directories: strings(perms.additionalDirectories),
        hooks: hookLines(doc.hooks).lines,
        hookFields: hookLines(doc.hooks).fields,
        disableAllHooks: doc.disableAllHooks === true,
        allMcp: doc.enableAllProjectMcpServers === true,
        enabledMcp: strings(doc.enabledMcpjsonServers),
        commands: new Map(COMMAND_KEYS.filter((k) => doc[k] !== undefined).map((k) => [k, JSON.stringify(doc[k])])),
        env: new Map(isRecord(doc.env) ? Object.entries(doc.env).map(([k, v]) => [k, JSON.stringify(v)]) : []),
    };
}
function readCodex(path, text) {
    const doc = parseCodexConfig(text, path);
    const sandbox = isRecord(doc.sandbox_workspace_write) ? doc.sandbox_workspace_write : {};
    const features = isRecord(doc.features) ? doc.features : {};
    const policy = isRecord(doc.shell_environment_policy) ? doc.shell_environment_policy : {};
    // A profile (selected by `profile` here or by `--profile`) sets the same keys: each profile's
    // values are compared as modes of their own.
    const modes = new Map();
    const tables = [["", doc]];
    if (isRecord(doc.profiles))
        for (const [name, p] of Object.entries(doc.profiles))
            if (isRecord(p))
                tables.push([`profiles.${name}.`, p]);
    for (const [prefix, t] of tables)
        for (const k of ["sandbox_mode", "approval_policy"])
            if (typeof t[k] === "string")
                modes.set(`${prefix}${k}`, t[k]);
    return {
        ...EMPTY,
        allow: sandbox.network_access === true ? ["sandbox_workspace_write.network_access"] : [],
        modes,
        directories: strings(sandbox.writable_roots),
        hooks: hookLines(doc.hooks).lines,
        hookFields: hookLines(doc.hooks).fields,
        disableAllHooks: features.hooks === false,
        commands: new Map(doc.notify !== undefined ? [["notify", JSON.stringify(doc.notify)]] : []),
        env: new Map(isRecord(policy.set)
            ? Object.entries(policy.set).map(([k, v]) => [k, JSON.stringify(v)])
            : []),
    };
}
/** OpenCode permission rules as `effect action resource` (OpenCode 2) or the OpenCode 1 map. */
function readOpenCode(path, text) {
    const doc = parseJsoncObject(text, path);
    const allow = [];
    const deny = [];
    const ask = [];
    const push = (effect, rule) => {
        if (effect === "allow")
            allow.push(normalize(rule));
        else if (effect === "deny")
            deny.push(normalize(rule));
        else if (effect === "ask")
            ask.push(normalize(rule));
    };
    const v2 = doc.permissions;
    if (Array.isArray(v2))
        for (const r of v2)
            if (isRecord(r))
                push(r.effect, `${String(r.action ?? "*")} ${String(r.resource ?? "*")}`);
    if (Array.isArray(doc.policies))
        for (const r of doc.policies)
            if (isRecord(r))
                push(r.effect, `policy ${String(r.action ?? "*")} ${String(r.resource ?? "*")}`);
    const v1 = doc.permission;
    if (typeof v1 === "string")
        push(v1, "* *");
    else if (isRecord(v1))
        for (const [tool, value] of Object.entries(v1)) {
            if (typeof value === "string")
                push(value, `${tool} *`);
            else if (isRecord(value))
                for (const [pattern, effect] of Object.entries(value))
                    push(effect, `${tool} ${pattern}`);
        }
    const plugins = [...strings(doc.plugins), ...strings(doc.plugin)].map((p) => `plugin: ${p}`);
    return { ...EMPTY, allow, deny, ask, hooks: plugins };
}
/** A plugin source file is one hook, identified by its path and content. */
function readPlugin(path, text) {
    const digest = createHash("sha256").update(text).digest("hex").slice(0, 16);
    return { ...EMPTY, hooks: [`plugin file ${path} sha256:${digest}`] };
}
function read(path, text) {
    switch (agentFormat(path)) {
        case "codex-config":
            return readCodex(path, text);
        case "opencode":
            return readOpenCode(path, text);
        case "opencode-plugin":
            return readPlugin(path, text);
        default:
            return readClaude(path, text);
    }
}
function isBroad(permission, broad) {
    if (broad.map(normalize).includes(permission))
        return true;
    // `Tool(*)` grants the whole tool, whatever the tool; an OpenCode rule whose action or
    // resource is a bare wildcard (`* *`, `tool.use *`, `shell *`) does the same.
    return (/^[A-Za-z_]+\(\*(?::\*)?\)$/.test(permission) ||
        /^(?:policy )?(?:\*|\S+ \*\*?|\S+ [a-z_]+:\*\*?)$/.test(permission));
}
export const agentPermissions = {
    inspect(path, text, rule) {
        const s = read(path, text);
        const out = [];
        for (const p of s.allow)
            if (isBroad(p, rule.broad))
                out.push({
                    code: "allow-broad",
                    path,
                    line: lineOf(text, p),
                    subject: p,
                    message: `permissions.allow grants "${safeValue(p)}", which lets the agent run any command or use the whole tool without asking`,
                    confidence: "semantic",
                    remediation: "Allow the specific commands the agent needs (e.g. `Bash(bun run test:*)`), not a whole tool or interpreter.",
                });
        const fullAccess = [...s.modes].find(([k, v]) => k.endsWith("sandbox_mode") && v === "danger-full-access")?.[0];
        if (s.modes.get("defaultMode") === "bypassPermissions" || fullAccess)
            out.push({
                code: "bypass-mode",
                path,
                line: lineOf(text, fullAccess ? "danger-full-access" : "bypassPermissions"),
                subject: fullAccess ?? "defaultMode",
                message: fullAccess
                    ? `${fullAccess} is danger-full-access: Codex runs every command without a sandbox`
                    : "permissions.defaultMode is bypassPermissions: every tool call runs without a permission check",
                confidence: "semantic",
                remediation: fullAccess
                    ? "Remove sandbox_mode or set it to workspace-write; widen access per command instead."
                    : "Remove defaultMode or set it to default; grant specific permissions instead.",
            });
        if (s.disableAllHooks)
            out.push({
                code: "hooks-disabled",
                path,
                subject: "disableAllHooks",
                message: agentFormat(path) === "codex-config"
                    ? "features.hooks is false: no configured Codex hook (guards, checks) runs"
                    : "disableAllHooks is true: no configured hook (guards, checks) runs",
                confidence: "semantic",
            });
        if (s.allMcp)
            out.push({
                code: "all-mcp-servers",
                path,
                subject: "enableAllProjectMcpServers",
                message: "enableAllProjectMcpServers is true: any MCP server a change adds to .mcp.json is enabled without review",
                confidence: "semantic",
                remediation: "List the reviewed servers in enabledMcpjsonServers instead.",
            });
        return out;
    },
    compare(path, beforeText, afterText, rule) {
        // A deleted settings file removes its deny and ask lists and its hooks too.
        const after = afterText === undefined ? EMPTY : read(path, afterText);
        const b = beforeText === undefined ? EMPTY : read(path, beforeText);
        const out = [];
        for (const p of listDelta(b.allow, after.allow).added)
            if (!isBroad(p, rule.broad))
                out.push({
                    code: "allow-added",
                    path,
                    line: lineOf(afterText, p),
                    subject: p,
                    message: `permissions.allow now grants "${safeValue(p)}" without asking`,
                    confidence: "semantic",
                    evidence: { after: safeValue(p) },
                });
        for (const [list, code] of [
            ["deny", "deny-removed"],
            ["ask", "ask-removed"],
        ])
            for (const p of listDelta(b[list], after[list]).removed)
                out.push({
                    code,
                    path,
                    subject: p,
                    message: `permissions.${list} no longer contains "${safeValue(p)}"`,
                    confidence: "semantic",
                    evidence: { before: safeValue(p) },
                    remediation: `Restore the ${list} entry; a guard should be removed only by the owner of the policy.`,
                });
        for (const key of new Set([...b.modes.keys(), ...after.modes.keys()])) {
            const ranks = MODE_RANKS[key.slice(key.lastIndexOf(".") + 1)] ?? {};
            // Unset is the client's default; an unknown value ranks as the most permissive.
            const rank = (m) => (m === undefined ? 1 : (ranks[m] ?? 5));
            const before = b.modes.get(key);
            const now = after.modes.get(key);
            if (rank(now) > rank(before))
                out.push({
                    code: "mode-widened",
                    path,
                    line: lineOf(afterText, key),
                    subject: key,
                    message: `${key === "defaultMode" ? "permissions.defaultMode" : key} widened from ${before ?? "(unset)"} to ${safeValue(now ?? "")}`,
                    confidence: "semantic",
                    evidence: { before: before ?? "(unset)", after: safeValue(now ?? "") },
                });
        }
        for (const d of listDelta(b.directories, after.directories).added)
            out.push({
                code: "directory-added",
                path,
                subject: d,
                message: `permissions.additionalDirectories now gives the agent access to "${safeValue(d)}"`,
                confidence: "semantic",
                evidence: { after: safeValue(d) },
            });
        for (const h of listDelta(b.hooks, after.hooks).removed)
            out.push({
                code: "hook-removed",
                path,
                subject: h,
                message: `hook removed: ${safeValue(h)}`,
                confidence: "semantic",
                evidence: { before: safeValue(h) },
                remediation: "Restore the hook; guards and checks run as hooks.",
            });
        for (const h of after.hooks)
            if (b.hookFields.has(h) && b.hookFields.get(h) !== after.hookFields.get(h))
                out.push({
                    code: "hook-changed",
                    path,
                    subject: h,
                    message: `hook handling changed (onFailure, timeout or another field): ${safeValue(h)}`,
                    confidence: "semantic",
                    evidence: {
                        before: safeValue(b.hookFields.get(h) ?? ""),
                        after: safeValue(after.hookFields.get(h) ?? ""),
                    },
                    remediation: "Restore onFailure and the timeout of a guard; a failing guard otherwise fails open.",
                });
        for (const h of listDelta(b.hooks, after.hooks).added)
            out.push({
                code: "hook-added",
                path,
                subject: h,
                message: `hook added; it runs a command on every matching event: ${safeValue(h)}`,
                confidence: "semantic",
                evidence: { after: safeValue(h) },
                remediation: "Review the command; a hook runs with the agent's access, without asking.",
            });
        for (const [key, value] of after.commands)
            if (b.commands.get(key) !== value)
                out.push({
                    code: "command-changed",
                    path,
                    subject: key,
                    message: `${key} now runs or points at something else`,
                    confidence: "semantic",
                    evidence: {
                        ...(b.commands.has(key) && { before: safeValue(b.commands.get(key)) }),
                        after: safeValue(value),
                    },
                    remediation: `Review ${key}: it runs a command with the agent's access.`,
                });
        for (const [key, value] of after.env)
            if (b.env.get(key) !== value)
                out.push({
                    code: "env-changed",
                    path,
                    subject: key,
                    message: `env.${key} ${b.env.has(key) ? "changed" : "added"}; environment variables can redirect the agent's traffic or credentials`,
                    confidence: "semantic",
                    evidence: {
                        ...(b.env.has(key) && { before: safeValue(b.env.get(key)) }),
                        after: safeValue(value),
                    },
                });
        for (const s of listDelta(b.enabledMcp, after.enabledMcp).added)
            out.push({
                code: "mcp-enabled",
                path,
                subject: s,
                message: `enabledMcpjsonServers now enables "${safeValue(s)}"`,
                confidence: "semantic",
                evidence: { after: safeValue(s) },
            });
        return out;
    },
};
