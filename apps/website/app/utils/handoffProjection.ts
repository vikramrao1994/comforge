/**
 * What the homepage's drawing may know of a recorded step (issue #227, R4): the ends, what passes, how
 * it ended and which record says so. A pure projection of lib/scenes.ts, whose build refuses what a
 * record does not carry. Meaning only: how it moves is utils/handoffMotion.ts, and nothing there can
 * change what is said here.
 */
import type { Outcome, Party, Scene } from "../../lib/scenes";

/** What stands at an end. Only an agent is a robot: a repository, checks, a pull request, Comforge and a person are not. */
export type Role = "client" | "coder" | "repository" | "checks" | "comforge" | "person" | "request";
export interface Handoff {
  runId: string;
  stageId: string;
  srcRole: Role;
  dstRole: Role;
  artifactKind: string;
  outcome: Outcome;
  evidenceRef: string | null;
  /** Without a record, or with an outcome that it leaves open, nothing moves and nobody acts. */
  isKnown: boolean;
}

/** The recorded MCP clients that only read and write records; any other runner builds. */
const CLIENTS = new Set(["planner", "reviewer", "reader"]);
export const roleOf = (p: Party): Role => (p.kind !== "agent" ? p.kind : CLIENTS.has(p.runner ?? "") ? "client" : "coder");

export const handoffOf = (s: Scene): Handoff => ({
  runId: s.evidence?.run ?? "",
  stageId: s.id,
  srcRole: roleOf(s.from),
  dstRole: roleOf(s.to),
  artifactKind: s.object.label,
  outcome: s.evidence ? s.outcome : "unknown",
  evidenceRef: s.evidence?.source ?? null,
  isKnown: !!s.evidence && s.outcome !== "unknown" && s.outcome !== "planned",
});

/** The outcome in a word, beside the drawing: never by colour alone. */
export const OUTCOMES: Record<Outcome, string> = {
  planned: "How it works",
  unknown: "Outcome unknown",
  transferred: "Handed over",
  returned: "Sent back",
  complete: "Passed",
  blocked: "Stopped",
};
export const wordOf = (s: Scene) => s.word ?? OUTCOMES[s.outcome];
/** The drawing in words, for who does not see it: who, to whom, what, and where it is now. */
export function saidOf(s: Scene): string {
  const end = s.outcome === "blocked" ? (s.to.kind === "checks" ? `Stopped there: ${s.boundary?.label}.` : `Stopped at ${s.boundary?.label}, not reached.`) : s.outcome === "unknown" ? `${s.boundary?.label ?? "Not recorded"}.` : `${wordOf(s)}.`;
  return `${s.from.who} to ${s.to.who}: ${s.object.label}. ${end}`;
}
