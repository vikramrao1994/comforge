/**
 * The block vocabulary (issue #223, revision R1): what a small unit of a screen is, the state it is
 * in, and the one action it recommends. Contracts for drawing only: nothing here asks the engine, and
 * whether a command is allowed is decided where it runs, never here. Pure, tested as tables.
 */
import type { Tone } from "./model.ts";

export type BlockState =
  | "idle"
  | "pending"
  | "running"
  | "needs-input"
  | "complete"
  | "blocked"
  | "unknown"
  | "failed"
  | "cancelled"
  | "stale";
export type BlockRole =
  | "status"
  | "action"
  | "attention"
  | "relationship"
  | "evidence"
  | "progress"
  | "handoff"
  | "decision"
  | "recovery";

/**
 * Ten states, ten glyphs: a state is told by its words and its shape, then by its tone. None of
 * them moves by itself; a change of state is the one short transition of StatusTag.
 */
export const STATES: Record<BlockState, { label: string; icon: string; tone: Tone }> = {
  idle: { label: "Ready", icon: "i-lucide-circle", tone: "neutral" },
  pending: { label: "Starting", icon: "i-lucide-loader", tone: "info" },
  running: { label: "Running", icon: "i-lucide-activity", tone: "info" },
  "needs-input": { label: "Your decision", icon: "i-lucide-message-circle", tone: "warn" },
  complete: { label: "Complete", icon: "i-lucide-circle-check", tone: "ok" },
  blocked: { label: "Blocked", icon: "i-lucide-shield-alert", tone: "error" },
  unknown: { label: "Outcome unknown", icon: "i-lucide-circle-help", tone: "error" },
  failed: { label: "Failed", icon: "i-lucide-circle-alert", tone: "error" },
  cancelled: { label: "Cancelled", icon: "i-lucide-circle-stop", tone: "neutral" },
  stale: { label: "Out of date", icon: "i-lucide-clock", tone: "warn" },
};

/** What a block is for, said above its title. */
export const ROLE_WORDS: Record<BlockRole, string> = {
  status: "Now",
  action: "Next step",
  attention: "Needs you",
  relationship: "How it connects",
  evidence: "Evidence",
  progress: "In progress",
  handoff: "Continue where you left off",
  decision: "Your decision",
  recovery: "Needs a look",
};

export interface BlockAction {
  /** Names it to the screen that draws the block; the screen decides what it does. */
  commandId: string;
  label: string;
  icon?: string;
  availability: "available" | "unavailable";
  /** Why it is not available: shown, never only a grey button. */
  reason?: string;
  /** What pressing it does or does not do, where that is not plain from its label. */
  consequence?: string;
  /** A native confirmation or a grant stands between the press and the effect. */
  needsAuthorisation: boolean;
  pending: boolean;
}
export interface BlockSource {
  repositoryId: string;
  snapshotId?: string;
  recordId?: string;
  observedAt?: string;
  coverage?: string;
  /** Who says it: the engine's record, the repository's files, or this window's own memory. */
  trust: "engine" | "repository" | "window";
}
export interface Block {
  id: string;
  role: BlockRole;
  label: string;
  detail?: string;
  state: BlockState;
  source?: BlockSource;
  /** At most one: the type has no room for a second. */
  primaryAction?: BlockAction;
  secondaryActions?: BlockAction[];
  /** Why what is said here may no longer hold. */
  staleReason?: string;
}

export const action = (
  commandId: string,
  label: string,
  more: Partial<BlockAction> = {},
): BlockAction => ({
  commandId,
  label,
  availability: "available",
  needsAuthorisation: false,
  pending: false,
  ...more,
});
