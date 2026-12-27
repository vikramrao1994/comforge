/**
 * A scene of the homepage (lib/scenes.ts) as a line to draw (utils/verbs.ts). The one place that says
 * what an outcome looks like: only what was passed on lies at its receiver.
 */
import type { Outcome, Party, Scene } from "../../lib/scenes";
import { identity } from "./agentIdentity";
import { CAPABILITY_ICONS } from "./capabilities";
import type { Line, LineEnd, LineStatus } from "./verbs";

const STATUS: Record<Outcome, LineStatus> = {
  planned: "planned",
  unknown: "unproven",
  transferred: "done",
  returned: "done",
  complete: "done",
  blocked: "stopped",
};
const TILES: Record<Party["kind"], { kind: string; icon: string }> = {
  agent: { kind: "agent", icon: "i-lucide-bot" },
  person: { kind: "human", icon: "i-lucide-user" },
  repository: { kind: "repository", icon: "i-lucide-folder-git-2" },
  checks: { kind: "local-engine", icon: "i-lucide-check-check" },
  comforge: { kind: "dispatcher", icon: CAPABILITY_ICONS.ledger },
};
const endOf = (p: Party): LineEnd => ({
  who: p.who,
  ...TILES[p.kind],
  // A face is a runner or principal that the record names; the agent's own word for itself is not one.
  face: p.kind === "agent" && p.runner ? identity(p.runner) : null,
  ...(p.pose ? { pose: p.pose } : {}),
});

export const lineOf = (s: Scene): Line => ({
  id: s.id,
  verb: s.verb,
  status: STATUS[s.outcome],
  way: s.outcome === "returned" ? "back" : "forward",
  from: endOf(s.from),
  to: endOf(s.to),
  object: s.object,
  boundary: s.boundary ?? null,
  ...(s.outcome === "planned" ? { missed: "" } : {}),
  text: s.text,
});
/** The outcome in a word, beside the drawing: never by colour alone. */
export const OUTCOMES: Record<Outcome, string> = {
  planned: "How it works",
  unknown: "Outcome unknown",
  transferred: "Passed on",
  returned: "Sent back",
  complete: "Passed",
  blocked: "Stopped",
};
