/**
 * The visual verbs of a handoff (issue #227, R2 and R3): what is done with the thing that passes, and
 * what its two ends do. One vocabulary and one drawing (components/HandoffLine.vue) for the website
 * and Comforge Studio, as for the agent's face: the desktop window imports both by path. Drawing only:
 * each side maps its own records to a line, and decides what is proven (Studio: ui/actorSources.ts;
 * the website: lib/scenes.ts). Neither can draw what the other cannot.
 */
import type { AgentIdentity } from "./agentIdentity";

export type Pose = "rest" | "work" | "ask" | "decide" | "check" | "review" | "stopped" | "gather";
export type Verb =
  | "hold"
  | "start"
  | "check"
  | "result"
  | "ask"
  | "answer"
  | "deliver"
  | "stop"
  | "return"
  | "find"
  | "take"
  | "relate";
/**
 * The verb decides the shape of the thing, its path, its mark and the props of both ends, in one place
 * (assets/css/handoff.css `[data-verb]`): a view never chooses a gesture. A pose is only ever what
 * the record says of that end.
 */
export const VERBS: Record<Verb, { from: Pose; to: Pose; mark?: "pass" | "stop" | "answer" }> = {
  hold: { from: "rest", to: "rest" },
  start: { from: "rest", to: "work" },
  check: { from: "rest", to: "check" },
  result: { from: "check", to: "rest", mark: "pass" },
  ask: { from: "ask", to: "decide" },
  answer: { from: "rest", to: "rest", mark: "answer" },
  // No mark: a pull request that waits for review is neither approved nor merged.
  deliver: { from: "rest", to: "review" },
  stop: { from: "rest", to: "rest", mark: "stop" },
  return: { from: "rest", to: "work" },
  find: { from: "gather", to: "rest" },
  take: { from: "rest", to: "rest" },
  relate: { from: "rest", to: "rest" },
};
/** The glyph of a pose, held at the side of who takes it; at rest there is none. */
export const PROPS: Record<Pose, string | null> = {
  rest: null,
  work: "i-lucide-wrench",
  ask: "i-lucide-hand",
  decide: "i-lucide-hourglass",
  check: "i-lucide-scan-search",
  review: "i-lucide-eye",
  stopped: "i-lucide-x",
  gather: "i-lucide-search", // icon-role: a pose's prop, not the retrieval capability
};

/** `done`: recorded as passed on. `stopped`: ended at a named boundary. `planned`, `unproven`: at its source. */
export type LineStatus = "done" | "stopped" | "planned" | "unproven";
export interface LineEnd {
  who: string;
  /** The shape of its tile: an agent's face or dashed tile, a person's round one, any other square. */
  kind: string;
  role?: string;
  /** The glyph of a tile without a face. */
  icon: string;
  /** A runner that was recorded: only then a face. */
  face?: AgentIdentity | null;
  /** A pose the record gives this end itself, over the verb's own. */
  pose?: Pose;
}
export interface Line {
  /** Another id is another handoff: only then does anything move. */
  id: string;
  verb: Verb;
  status: LineStatus;
  way: "forward" | "back";
  from: LineEnd;
  to: LineEnd;
  object: { label: string; icon: string; kind?: string };
  /** The verb's mark is not earned here. */
  unmarked?: boolean;
  /** `unknown`: nothing was stopped; what is known ends here. */
  boundary?: { label: string; detail?: string; unknown?: boolean } | null;
  /** What is said of a receiver that nothing reached. */
  missed?: string | null;
  /** From a read that failed: as last read, nobody at work. */
  lastRead?: boolean;
  /** All of it, in words: the same sentence for everyone. */
  text: string;
}
