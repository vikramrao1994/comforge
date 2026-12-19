import { createHash } from "node:crypto";
import { clientSecretSupport, secretScope } from "./secrets.js";
export const NO_POLICY_SUPPORT = {
    commands: "none",
    mcp: "none",
    userSettings: "always",
};
const INHERIT = {
    mode: "inherit",
    commands: [],
    mcp: {},
    env: [],
    path: [],
    requires: [],
    unenforced: {},
};
/** The policy of one repository key for one client; `checkout` fills `{checkout}` in MCP args. */
export function effectivePolicy(config, repositoryKey, adapter, checkout = null) {
    const scope = secretScope(config, repositoryKey);
    const support = clientSecretSupport(scope, adapter.capabilities.secrets);
    const secrets = {
        names: scope?.names ?? [],
        verify: scope?.verifyNames ?? [],
        source: scope?.source ?? null,
        scope: scope?.digest ?? null,
        client: support.client,
        conflicts: support.conflicts,
    };
    const entry = config.repositories[repositoryKey];
    const policy = entry?.agentPolicy ?? INHERIT;
    const client = config.agents.clients[adapter.id] ?? {};
    const enforcement = adapter.capabilities.policy ?? NO_POLICY_SUPPORT;
    const refusals = [];
    const ack = policy.unenforced[adapter.id] ?? {};
    const servers = Object.entries(policy.mcp)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, s]) => ({
        id,
        command: s.command,
        args: s.args.map((a) => (a === "{checkout}" && checkout !== null ? checkout : a)),
        env: [...s.env],
        tools: [...s.tools],
        mode: s.mode,
        pins: { ...(s.pins ?? {}) },
    }));
    let out;
    if (policy.mode === "inherit") {
        out = {
            repository: repositoryKey,
            agent: adapter.id,
            mode: "inherit",
            source: "client-defaults",
            commands: { allowed: [], enforcement: "inherited" },
            mcp: { servers: [], enforcement: "inherited" },
            userSettings: "inherited",
            env: [...(client.passEnv ?? [])],
            path: [...(client.path ?? [])],
            requires: [...policy.requires],
            refusals,
        };
    }
    else {
        // Each part: enforced by the client, acknowledged as not, or refused.
        const decide = (supported, acknowledged, capability) => {
            if (supported)
                return "enforced";
            if (acknowledged)
                return "acknowledged-unenforced";
            refusals.push({ capability, reason: "policy-unenforceable", agent: adapter.id });
            return "unenforceable";
        };
        const commands = decide(enforcement.commands === "allowlist", ack.commands === "acknowledged", "commands");
        const mcp = decide(enforcement.mcp === "strict-config", ack.mcp === "acknowledged", "mcp");
        // A client whose user settings always apply could widen the command list through them:
        // covered by the same acknowledgement as its commands (and refused once with them).
        const userSettings = enforcement.userSettings === "excludable"
            ? "enforced"
            : ack.commands === "acknowledged"
                ? "acknowledged-unenforced"
                : commands === "unenforceable"
                    ? "unenforceable"
                    : decide(false, false, "user-settings");
        out = {
            repository: repositoryKey,
            agent: adapter.id,
            mode: "enforce",
            source: "repository",
            commands: { allowed: [...policy.commands], enforcement: commands },
            // A client that cannot be given exactly these servers is given none by the dispatcher.
            mcp: { servers: mcp === "enforced" ? servers : [], enforcement: mcp },
            userSettings,
            env: [...policy.env],
            path: [...policy.path],
            requires: [...policy.requires],
            refusals,
        };
    }
    const { refusals: _r, ...hashed } = out;
    const digest = createHash("sha256")
        .update(JSON.stringify(scope ? { ...hashed, secrets } : hashed))
        .digest("hex");
    return { ...out, secrets, digest };
}
/** The client settings a launch uses under a policy: `enforce` replaces PATH and variables. */
export function entryUnder(entry, policy) {
    return policy.mode === "enforce"
        ? { ...entry, passEnv: [...policy.env], path: [...policy.path] }
        : entry;
}
/** Whether a command line (as words) is allowed by a policy's command prefixes. */
export function commandAllowed(words, allowed) {
    return allowed.some((rule) => {
        const prefix = rule.split(" ");
        return prefix.length <= words.length && prefix.every((w, i) => words[i] === w);
    });
}
/** A short, identifier-only view for events and `doctor` (no paths, no arguments). */
export function policySummary(p) {
    return {
        policy: p.digest.slice(0, 16),
        mode: p.mode,
        commands: p.commands.allowed.length,
        commandsEnforcement: p.commands.enforcement,
        mcpServers: p.mcp.servers.length,
        mcpDeclared: p.mcp.servers.filter((s) => s.mode === "declared").length,
        mcpEnforcement: p.mcp.enforcement,
        userSettings: p.userSettings,
        // 0.5.0 (issue #178): the count and the scope, never a value; absent when none are passed.
        // Issue #181 (1): never the joined names, which outgrow an event's detail bound; the names
        // are in `doctor` and `dispatch policy`, and the scope digest identifies them.
        ...(p.secrets.scope
            ? {
                secrets: p.secrets.names.length,
                secretScope: p.secrets.scope.slice(0, 16),
            }
            : {}),
    };
}
/**
 * Issue #181 (6): allow rules in the legacy `Bash(<words>:*)` form, with the rules that say what
 * was meant. Claude Code matches `Bash(bun run test:*)` against `bun run test` and `bun run test
 * <args>` only: never `bun run test:affected`, so a colon-named script it seems to allow is denied
 * (under `dontAsk`, without a prompt). The space-wildcard form says the same thing visibly, and a
 * colon-named script gets its own rule.
 */
export function colonWildcardRules(rules) {
    const out = [];
    for (const rule of rules) {
        const m = /^Bash\((.+):\*\)$/.exec(rule);
        if (!m)
            continue;
        const words = m[1].trim();
        out.push({ rule, suggest: [`Bash(${words})`, `Bash(${words} *)`] });
    }
    return out;
}
