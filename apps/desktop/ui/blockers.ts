/**
 * One prioritized list of what stands between a repository and a job that can run (issue #206
 * R3 §2), from facts the engine and the native store report: the readiness planner's findings,
 * each bound value's state in the credential store, the effective policy, the configuration in
 * use, the route itself. Nothing here decides readiness; it orders and words what was reported,
 * with the impact on a named check and one reviewable fix. A fix never bypasses a check: the most
 * it drafts is the exact command a declared check runs.
 */
import type { Activation } from "./activation.ts";
import type { CredentialState, PolicyState } from "./repositoryDraft.ts";

export type BlockerLevel = "action" | "manual" | "unknown";

export type BlockerFix =
  | {
      kind: "tab";
      tab: "environment" | "capabilities" | "automation" | "governance";
      label: string;
    }
  | { kind: "allow-command"; command: string; label: string }
  | { kind: "explain"; text: string; label: string };

export interface Blocker {
  id: string;
  level: BlockerLevel;
  /** What is missing, in a few words: "cargo missing". */
  title: string;
  /** What it stops: "desktop cannot run (the agent)". */
  impact: string;
  fix: BlockerFix;
}

export interface ReadinessFinding {
  status: "missing" | "forbidden" | "unknown";
  reason: string;
  phase: "agent" | "verification";
  subject: string;
  remedy: string;
}
export interface AgentReadiness {
  agent: string;
  declared: "trusted-base" | "unavailable";
  problem: string | null;
  checks: { name: string; required: boolean; status: string; findings: ReadinessFinding[] }[];
}

export interface BlockerInput {
  /** Engine readiness per agent, or null when this engine cannot say. */
  readiness: AgentReadiness[] | null;
  bindings: { name: string; from?: string; phases?: string[] }[];
  credentialOf: (from: string | undefined) => CredentialState;
  policy: PolicyState;
  activation: Activation;
  /** The route's own agent, and the agents this dispatcher allows. */
  routeAgent: string | null;
  allowedAgents: readonly string[];
}

const PHASE = (p: "agent" | "verification") => (p === "agent" ? "the agent" : "verification");
const RANK: Record<BlockerLevel, number> = { action: 0, manual: 1, unknown: 2 };

export function rootBlockers(input: BlockerInput): Blocker[] {
  const out = new Map<string, Blocker & { impacts: string[] }>();
  const add = (b: Blocker) => {
    // One root cause, one line: "cargo missing" for three checks is one blocker naming three.
    const known = out.get(b.id);
    if (known) {
      if (!known.impacts.includes(b.impact)) known.impacts.push(b.impact);
      if (RANK[b.level] < RANK[known.level]) known.level = b.level;
    } else out.set(b.id, { ...b, impacts: [b.impact] });
  };

  // The route asks for an agent this dispatcher does not allow: a global ceiling overrides it.
  if (input.routeAgent && !input.allowedAgents.includes(input.routeAgent))
    add({
      id: `agent:${input.routeAgent}`,
      level: "action",
      title: `${input.routeAgent} is not allowed by this dispatcher`,
      impact: "no job here can launch",
      fix: {
        kind: "explain",
        label: "How to fix",
        text: `Allow ${input.routeAgent} in the dispatch configuration's agents, or choose an allowed agent for this repository.`,
      },
    });

  if (input.policy.status === "failed")
    add({
      id: "policy",
      level: "action",
      title: "Effective policy could not be read",
      impact: input.policy.message,
      fix: { kind: "explain", label: "How to fix", text: input.policy.recovery },
    });
  if (input.policy.status === "ready" || input.policy.status === "stale")
    for (const p of input.policy.policies.filter((x) => x.launchable === false))
      add({
        id: `launch:${p.agent}`,
        level: "action",
        title: `${p.agent} cannot enforce ${(p.refusals ?? []).map((r) => r.capability).join(", ") || "this policy"}`,
        impact: `no job can launch with ${p.agent}`,
        fix: { kind: "tab", tab: "capabilities", label: "Review capabilities" },
      });

  for (const b of input.bindings) {
    const state = input.credentialOf(b.from);
    const phases = (b.phases ?? ["agent"])
      .map((p) => (p === "verify" ? "verification" : "the agent"))
      .join(" and ");
    if (state === "absent" || state === "unreadable")
      add({
        id: `value:${b.name}`,
        level: "action",
        title: `${b.name} ${state === "absent" ? "has no stored value" : "cannot be read from the credential store"}`,
        impact: `jobs giving it to ${phases} are held`,
        fix: { kind: "tab", tab: "environment", label: "Resolve" },
      });
  }

  for (const a of input.readiness ?? []) {
    if (a.declared === "unavailable")
      add({
        id: `declared:${a.agent}`,
        level: "unknown",
        title: "The repository's declared checks could not be read",
        impact: `readiness for ${a.agent} is unknown (${a.problem ?? "unreadable"})`,
        fix: { kind: "tab", tab: "governance", label: "Check the setup" },
      });
    for (const c of a.checks) {
      // Declared deferrable and unable to run here: not a blocker, the owner's to take on.
      if (c.status === "owner-pending") {
        add({
          id: `owner:${c.name}`,
          level: "manual",
          title: `${c.name}: yours to run, if you choose`,
          impact: `${c.findings.map((f) => `${f.subject} missing`).join(", ") || "it cannot run here"}; the approval can defer it to you (a draft delivery)`,
          fix: {
            kind: "explain",
            label: "How",
            text: `Tick "I'll run ${c.name} myself" when you approve, or fix it: ${c.findings[0]?.remedy ?? "make it runnable here"}`,
          },
        });
        continue;
      }
      for (const f of c.findings) {
        const cannot = `${c.name} cannot run (${PHASE(f.phase)})`;
        if (f.reason === "program-missing")
          add({
            id: `program:${f.subject}:${f.phase}`,
            level: c.required ? "action" : "manual",
            title: `${f.subject} missing`,
            impact: cannot,
            fix: { kind: "explain", label: "How to fix", text: f.remedy },
          });
        else if (f.reason === "command-denied")
          add({
            id: `command:${f.subject}`,
            level: c.required ? "action" : "manual",
            title: `${f.subject} not permitted`,
            impact: `${c.name} cannot run`,
            fix: { kind: "allow-command", command: f.subject, label: "Allow exactly this" },
          });
        else if (f.reason === "value-unbound")
          add({
            id: `bind:${f.subject}`,
            level: c.required ? "action" : "manual",
            title: `${f.subject} not given to verification`,
            impact: cannot,
            fix: { kind: "tab", tab: "environment", label: "Choose access" },
          });
        else if (f.reason === "network-not-probed")
          add({
            id: `network:${c.name}`,
            level: "manual",
            title: "Network required",
            impact: `${c.name}: run it where the network is reachable, or by hand`,
            fix: { kind: "explain", label: "Why", text: f.remedy },
          });
        else if (f.reason === "browser-not-probed")
          add({
            id: `browser:${c.name}`,
            level: "manual",
            title: "Browser runtime required",
            impact: `${c.name}: not checked before launch`,
            fix: { kind: "explain", label: "Why", text: f.remedy },
          });
        else if (f.reason === "command-not-in-client-rules")
          add({
            id: `client-rule:${f.subject}`,
            level: "unknown",
            title: `${f.subject} is not in the client's rules`,
            impact: `${c.name}: only the client's own settings could allow it`,
            fix: { kind: "tab", tab: "capabilities", label: "Review capabilities" },
          });
        else if (f.reason === "command-unchecked")
          add({
            id: "client-settings",
            level: "unknown",
            title: "The agent's own settings decide its commands",
            impact: "whether it may run the checks is unknown",
            fix: { kind: "tab", tab: "capabilities", label: "Review capabilities" },
          });
      }
    }
  }

  if (input.activation.state === "restart-needed")
    add({
      id: "restart",
      level: "action",
      title: "The running dispatcher uses an earlier configuration",
      impact: "new jobs start under the old settings until it restarts",
      fix: {
        kind: "explain",
        label: "How to fix",
        text: "Drain the dispatcher (Settings › General), then start it again. Approved jobs keep what they were approved for.",
      },
    });

  return [...out.values()]
    .map(({ impacts, ...b }) => ({ ...b, impact: impacts.join("; ") }))
    .sort((x, y) => RANK[x.level] - RANK[y.level]);
}

/** The one-word summary over every blocker: needs action, manual verification, unknown, ready. */
/**
 * `complete`: the engine's readiness was read. Without it, no blocker found is no evidence: the
 * summary is `unknown`, never `ready` (a fake green is worse than a gap).
 */
export function readinessSummary(
  blockers: readonly Blocker[],
  checking: boolean,
  complete: boolean,
): "checking" | "action" | "manual" | "unknown" | "ready" {
  if (checking) return "checking";
  if (blockers.some((b) => b.level === "action")) return "action";
  if (blockers.some((b) => b.level === "manual")) return "manual";
  if (blockers.some((b) => b.level === "unknown") || !complete) return "unknown";
  return "ready";
}
