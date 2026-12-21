import { commandAllowed } from "./policy.js";
import { resolveProgram } from "./preflight.js";
/**
 * 0.8.0 (issue #206, R1): whether a repository's declared checks can be *attempted* by a job of
 * this dispatcher, before anyone authorizes it. One deterministic planner; clients (Studio, the
 * CLI, MCP) show its findings and decide nothing themselves.
 *
 * Passive, like the launch preflight: a program is resolved on a PATH and never run, a command is
 * matched against the enforced allowlist, a value is a bound *name*. Network and browser needs
 * are declared, not probed: `unknown`, never `ready`. `ready` means "nothing known stands in the
 * way at this time", not that a check will pass, nor that a value works with its provider.
 */
export const READINESS_STATUSES = [
    "ready",
    "missing",
    "forbidden",
    "unknown",
    "owner-pending",
];
export const READINESS_REASONS = [
    /** A program is not on the PATH of the phase that runs it. */
    "program-missing",
    /** An enforced policy does not allow the agent to run the command. */
    "command-denied",
    /** The client's own settings decide (policy not enforced): not knowable here. */
    "command-unchecked",
    /**
     * Under the client's own settings, Claude Code's rules the dispatcher passes do not allow it:
     * only the person's own client settings could (issue #206, R1 follow-up).
     */
    "command-not-in-client-rules",
    /** A declared value is not bound to the verification phase of this repository. */
    "value-unbound",
    /** Declared network need: not probed. */
    "network-not-probed",
    /** Declared browser runtime: not probed. */
    "browser-not-probed",
    /** 0.8.0 (issue #206 R4): the owner's probe could not reach the network from here. */
    "network-unreachable",
    /** 0.8.0 (issue #206 R4): the owner's probe found no browser runtime here. */
    "browser-missing",
];
/**
 * Whether Claude Code's allow rules allow a command, as the client matches them: `Bash` or
 * `Bash(*)` allows any; `Bash(words)` exactly those words; `Bash(words *)` and the legacy
 * `Bash(words:*)` those words alone or followed by arguments, never a longer word
 * (`Bash(bun run test:*)` does not allow `bun run test:e2e`). Anything else allows nothing here.
 */
export function clientRuleAllows(rules, run) {
    const command = run.join(" ");
    return rules.some((rule) => {
        if (rule === "Bash" || rule === "Bash(*)")
            return true;
        const m = /^Bash\((.+)\)$/.exec(rule);
        if (!m)
            return false;
        const body = m[1].trim();
        const prefix = body.endsWith(":*")
            ? body.slice(0, -2)
            : body.endsWith(" *")
                ? body.slice(0, -2)
                : null;
        if (prefix === null)
            return command === body;
        return command === prefix.trim() || command.startsWith(`${prefix.trim()} `);
    });
}
const RANK = {
    ready: 0,
    unknown: 1,
    "owner-pending": 1,
    missing: 2,
    forbidden: 3,
};
const worst = (findings) => findings.reduce((w, f) => (RANK[f.status] > RANK[w] ? f.status : w), "ready");
/** A program word as a readiness subject: a bare name (a path-like word is the checkout's). */
const programOf = (run) => {
    const first = run[0];
    return first && !first.includes("/") ? first : null;
};
export function planReadiness(input) {
    const resolve = input.resolve ?? ((program, p) => resolveProgram(program, "/", p));
    const enforced = input.policy.mode === "enforce";
    const out = [];
    for (const check of input.checks) {
        const findings = [];
        const programs = [
            ...new Set([programOf(check.run), ...(check.requires?.programs ?? [])].filter((p) => Boolean(p))),
        ];
        for (const program of programs) {
            if (!resolve(program, input.verificationPath))
                findings.push({
                    status: "missing",
                    reason: "program-missing",
                    phase: "verification",
                    subject: program,
                    remedy: `Install ${program} where the dispatcher runs, or put its folder on the dispatcher's PATH.`,
                });
            if (!resolve(program, input.agentPath))
                findings.push({
                    status: "missing",
                    reason: "program-missing",
                    phase: "agent",
                    subject: program,
                    remedy: `Add ${program}'s folder to the agent's PATH (agentPolicy.path, or agents.clients.<agent>.path).`,
                });
        }
        if (!enforced && input.clientRules) {
            if (!clientRuleAllows(input.clientRules, check.run))
                findings.push({
                    status: "unknown",
                    reason: "command-not-in-client-rules",
                    phase: "agent",
                    subject: check.run.join(" "),
                    remedy: `No rule the dispatcher gives the client allows it: add "Bash(${check.run.join(" ")})" to agents.clients.<agent>.allowedTools, or enforce this repository's policy.`,
                });
        }
        else if (!enforced)
            findings.push({
                status: "unknown",
                reason: "command-unchecked",
                phase: "agent",
                subject: check.run.join(" "),
                remedy: "The client's own settings decide whether the agent may run it: enforce this repository's policy to know.",
            });
        else if (!commandAllowed([...check.run], input.policy.commands.allowed))
            findings.push({
                status: "forbidden",
                reason: "command-denied",
                phase: "agent",
                subject: check.run.join(" "),
                remedy: `Allow exactly "${check.run.join(" ")}" in this repository's commands (a shorter prefix allows more).`,
            });
        for (const name of check.requires?.values ?? [])
            if (!input.verifyValues.includes(name))
                findings.push({
                    status: "missing",
                    reason: "value-unbound",
                    phase: "verification",
                    subject: name,
                    remedy: `Bind ${name} to the verification phase (Studio: Environment), with its exact name.`,
                });
        if (check.requires?.network && input.probed?.network === "unreachable")
            findings.push({
                status: "missing",
                reason: "network-unreachable",
                phase: "verification",
                subject: "network",
                remedy: "The probe could not reach GitHub from here: check the dispatcher's network and proxy settings.",
            });
        else if (check.requires?.network && input.probed?.network !== "reachable")
            findings.push({
                status: "unknown",
                reason: "network-not-probed",
                phase: "verification",
                subject: "network",
                remedy: "It declares a network need, which is not probed: run it where the network is known to be reachable.",
            });
        if (check.requires?.browser && input.probed?.browser === "not-found")
            findings.push({
                status: "missing",
                reason: "browser-missing",
                phase: "verification",
                subject: "browser",
                remedy: "No browser runtime was found where verification runs: install the one the check uses (for example with its test tool's install command).",
            });
        else if (check.requires?.browser && input.probed?.browser !== "found")
            findings.push({
                status: "unknown",
                reason: "browser-not-probed",
                phase: "verification",
                subject: "browser",
                remedy: "It declares a browser runtime, which is not probed: install it where verification runs.",
            });
        const status = worst(findings);
        out.push({
            name: check.name,
            required: check.required,
            // Declared deferrable and unable to run here: the owner may take it on, never "ready".
            status: check.defer === "owner" && (status === "missing" || status === "forbidden")
                ? "owner-pending"
                : status,
            findings,
        });
    }
    return {
        checks: out,
        summary: {
            ready: out.filter((c) => c.status === "ready").length,
            blocked: out.filter((c) => c.required && (c.status === "missing" || c.status === "forbidden"))
                .length,
            unknown: out.filter((c) => c.status === "unknown").length,
            optional: out.filter((c) => !c.required).length,
            ownerPending: out.filter((c) => c.status === "owner-pending").length,
        },
    };
}
/** The stage a remote probe stopped at, from its failure. */
export function probeStage(failure) {
    if (!failure)
        return "ok";
    const r = failure.replace(/^remote:/, "");
    if (r === "url-not-https" || r === "destination-private" || r === "redirect-refused")
        return "policy";
    if (r === "destination-unresolved")
        return "dns";
    if (r.startsWith("auth"))
        return "auth";
    if (r === "protocol" || r === "response-too-large")
        return "handshake";
    return "connect";
}
export function mcpReadiness(input) {
    return input.servers.map((s) => {
        const reasons = [];
        const env = [];
        if (input.enforcement !== "enforced")
            reasons.push("client-not-enforceable");
        if (s.url) {
            // A remote server: its credential, by name, must be in the dispatcher's environment.
            // Whether its destination answers is the owner's probe (`mcp-probe`), never assumed.
            const secret = s.auth?.kind === "bearer"
                ? s.auth.secret
                : s.auth?.kind === "oauth"
                    ? s.auth.refreshSecret
                    : null;
            if (secret && input.env[secret] === undefined) {
                reasons.push("auth-missing");
                env.push(secret);
            }
        }
        else if (!input.executable(s.command))
            reasons.push("command-missing");
        const secret = s.env.filter((n) => input.secretEnv.test(n));
        const absent = s.env.filter((n) => !input.secretEnv.test(n) && input.env[n] === undefined);
        if (secret.length > 0)
            reasons.push("secret-env-withheld");
        if (absent.length > 0)
            reasons.push("env-missing");
        env.push(...secret, ...absent);
        if (s.mode === "declared")
            reasons.push("declared-unverified");
        const status = reasons.includes("client-not-enforceable")
            ? "unsupported"
            : reasons.some((r) => r !== "declared-unverified")
                ? "missing"
                : reasons.length > 0
                    ? "unverified"
                    : "ready";
        return { server: s.id, status, reasons, env };
    });
}
