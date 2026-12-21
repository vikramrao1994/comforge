import { commandAllowed, type EffectivePolicy } from "./policy.ts";
import { resolveProgram } from "./preflight.ts";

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

export const READINESS_STATUSES = ["ready", "missing", "forbidden", "unknown"] as const;
export type ReadinessStatus = (typeof READINESS_STATUSES)[number];

/** A declared check, from the repository's trusted configuration (never from the candidate). */
export interface DeclaredCheck {
  name: string;
  run: readonly string[];
  /** `validation.commands` are required; `verification.optional` are not. */
  required: boolean;
  requires?: {
    programs?: readonly string[];
    values?: readonly string[];
    network?: boolean;
    browser?: boolean;
  };
}

export const READINESS_REASONS = [
  /** A program is not on the PATH of the phase that runs it. */
  "program-missing",
  /** An enforced policy does not allow the agent to run the command. */
  "command-denied",
  /** The client's own settings decide (policy not enforced): not knowable here. */
  "command-unchecked",
  /** A declared value is not bound to the verification phase of this repository. */
  "value-unbound",
  /** Declared network need: not probed. */
  "network-not-probed",
  /** Declared browser runtime: not probed. */
  "browser-not-probed",
] as const;
export type ReadinessReason = (typeof READINESS_REASONS)[number];

export interface ReadinessFinding {
  status: Exclude<ReadinessStatus, "ready">;
  reason: ReadinessReason;
  /** Which run of the check: the agent's (it is told to run checks) or verification's. */
  phase: "agent" | "verification";
  /** A program or variable name, or the check's own command words. Never a path or a value. */
  subject: string;
  /** One sentence for a person: what to change, and where. */
  remedy: string;
}

export interface CheckReadiness {
  name: string;
  required: boolean;
  status: ReadinessStatus;
  findings: ReadinessFinding[];
}

export interface ReadinessInput {
  checks: readonly DeclaredCheck[];
  policy: EffectivePolicy;
  /** The PATH the agent will have (`agentEnvironment` under the policy). */
  agentPath: string;
  /** The PATH verification runs with (the dispatcher's own environment). */
  verificationPath: string;
  /** Names bound to this repository's verification phase (`agentPolicy.secrets.pass`). */
  verifyValues: readonly string[];
  /** Injectable for tests: where a program resolves, or null. */
  resolve?: (program: string, path: string) => string | null;
}

const RANK: Record<ReadinessStatus, number> = { ready: 0, unknown: 1, missing: 2, forbidden: 3 };
const worst = (findings: readonly ReadinessFinding[]): ReadinessStatus =>
  findings.reduce<ReadinessStatus>((w, f) => (RANK[f.status] > RANK[w] ? f.status : w), "ready");

/** A program word as a readiness subject: a bare name (a path-like word is the checkout's). */
const programOf = (run: readonly string[]): string | null => {
  const first = run[0];
  return first && !first.includes("/") ? first : null;
};

export function planReadiness(input: ReadinessInput): {
  checks: CheckReadiness[];
  summary: { ready: number; blocked: number; unknown: number; optional: number };
} {
  const resolve = input.resolve ?? ((program, p) => resolveProgram(program, "/", p));
  const enforced = input.policy.mode === "enforce";
  const out: CheckReadiness[] = [];
  for (const check of input.checks) {
    const findings: ReadinessFinding[] = [];
    const programs = [
      ...new Set(
        [programOf(check.run), ...(check.requires?.programs ?? [])].filter((p): p is string =>
          Boolean(p),
        ),
      ),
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
    if (!enforced)
      findings.push({
        status: "unknown",
        reason: "command-unchecked",
        phase: "agent",
        subject: check.run.join(" "),
        remedy:
          "The client's own settings decide whether the agent may run it: enforce this repository's policy to know.",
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
    if (check.requires?.network)
      findings.push({
        status: "unknown",
        reason: "network-not-probed",
        phase: "verification",
        subject: "network",
        remedy:
          "It declares a network need, which is not probed: run it where the network is known to be reachable.",
      });
    if (check.requires?.browser)
      findings.push({
        status: "unknown",
        reason: "browser-not-probed",
        phase: "verification",
        subject: "browser",
        remedy:
          "It declares a browser runtime, which is not probed: install it where verification runs.",
      });
    out.push({ name: check.name, required: check.required, status: worst(findings), findings });
  }
  return {
    checks: out,
    summary: {
      ready: out.filter((c) => c.status === "ready").length,
      blocked: out.filter((c) => c.required && (c.status === "missing" || c.status === "forbidden"))
        .length,
      unknown: out.filter((c) => c.status === "unknown").length,
      optional: out.filter((c) => !c.required).length,
    },
  };
}
