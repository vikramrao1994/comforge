/**
 * The portable part of an agent's identity (#203, revision 1): who a runner is and which face it
 * shows for a recorded state. One source for Comforge Studio and the website (`AgentAvatar.vue`
 * and `agent-avatar.css` beside it are the other two parts of the contract). Pure, with no imports:
 * no window bridge, no engine type, nothing native, so a static page can use it as it is.
 *
 * An identity is a runner id as configured or recorded, shown with its own name; it never claims a
 * provider is installed, signed in, online or using a given model.
 */

/** A status tone, as the window's labels and the avatar's badge use it. */
export type Tone = "neutral" | "info" | "warn" | "error" | "ok";

/** Runners with an identity of their own; any other id is a generic runner under its own id. */
const KNOWN: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
};

export interface AgentIdentity {
  /** The id as configured or recorded (null: none known). */
  id: string | null;
  /** What the person reads: the known name, the id itself, or "No agent". */
  name: string;
  /** The identity accent: a known runner's, "custom" for any other id, "none" without one. */
  variant: "claude-code" | "codex" | "opencode" | "custom" | "none";
}

/** A runner id as text the window may show: bounded, without control characters. */
const plainId = (id: string) => id.replace(/[^\w.@:/-]/g, "").slice(0, 40);

export function identity(id: string | null | undefined): AgentIdentity {
  if (!id) return { id: null, name: "No agent", variant: "none" };
  const clean = plainId(id);
  if (!clean) return { id: null, name: "Unknown agent", variant: "none" };
  const known = KNOWN[clean];
  return known
    ? { id: clean, name: known, variant: clean as AgentIdentity["variant"] }
    : { id: clean, name: clean, variant: "custom" };
}

/**
 * An agent's expression from its recorded state only (#201, R15): no expression is invented. A
 * question or an approval looks up; a block or a failure is alarmed; running or verifying works.
 * An uncertain, stale or unknown outcome is not a failure: it keeps the neutral face.
 */
export type Expression = "attentive" | "alarmed" | "working" | "idle";
export function expressionOf(state: string): Expression {
  if (state === "question" || state === "approval" || state === "waiting-you") return "attentive";
  if (["blocked-before-launch", "blocked", "failed"].includes(state)) return "alarmed";
  if (state === "running" || state === "verifying" || state === "current") return "working";
  return "idle";
}
