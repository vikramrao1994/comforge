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
        command: s.command ?? "",
        // Remote servers carry these; a local one keeps its earlier shape (and digest).
        ...(s.url ? { url: s.url, auth: s.auth ?? { kind: "none" } } : {}),
        ...(s.allowPrivate ? { allowPrivate: true } : {}),
        args: s.args.map((a) => (a === "{checkout}" && checkout !== null ? checkout : a)),
        env: [...s.env],
        tools: [...s.tools],
        mode: s.mode,
        pins: { ...(s.pins ?? {}) },
    }));
    let out;
    let research = null;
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
        if (policy.research) {
            const wanted = policy.research;
            research = {
                webSearch: wanted.webSearch,
                webFetch: wanted.webFetch,
                enforcement: decide(enforcement.research === "allowlist", ack.research === "acknowledged", "research"),
            };
        }
        if (policy.evidence === "protected" && config.isolation.deployment === "attended")
            refusals.push({ capability: "evidence", reason: "evidence-unprotected", agent: adapter.id });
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
    // Under `inherit` the client's own settings decide its research tools: reported, never refused.
    if (policy.mode === "inherit" && policy.research)
        research = { ...policy.research, enforcement: "inherited" };
    const tdd = entry?.tdd ?? null;
    const { refusals: _r, ...hashed } = out;
    // Each later part is hashed only when it says something, so an earlier policy keeps its digest.
    const digest = createHash("sha256")
        .update(JSON.stringify({
        ...hashed,
        ...(scope ? { secrets } : {}),
        ...(research ? { research } : {}),
        ...(tdd ? { tdd } : {}),
        ...(policy.evidence ? { evidence: policy.evidence } : {}),
    }))
        .digest("hex");
    return {
        ...out,
        secrets,
        research,
        tdd,
        ...(policy.evidence ? { evidence: policy.evidence } : {}),
        digest,
    };
}
/**
 * 0.7.0 (issue #198): the digest an authorization binds for one client: the effective policy with
 * no checkout filled in, so the digest seen when authorizing is the one recomputed at launch.
 */
export function policyDigest(config, repositoryKey, adapter) {
    return effectivePolicy(config, repositoryKey, adapter, null).digest;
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
        ...(p.research
            ? {
                webSearch: p.research.webSearch,
                webFetch: p.research.webFetch,
                researchEnforcement: p.research.enforcement,
            }
            : {}),
        ...(p.tdd ? { tdd: p.tdd } : {}),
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
