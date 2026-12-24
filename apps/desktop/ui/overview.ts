/**
 * Issue #208 §2: the overview's model. Pure, tested (ui/test/overview.test.ts).
 *
 * A repository card keeps what is configured (the agent the configuration names) apart from what
 * the queue records now (the agents of jobs that are running). Every job counts once, in its
 * phase (presentation.ts `phaseOf`: the inbox first); a count opens Executions filtered by that repository and
 * phase. "Needs you" is grouped by kind, most urgent first, a few rows each.
 */
import { action, type Block, type BlockState } from "./blocks.ts";
import { type InboxCategory, type InboxItem, inbox, type Phase, phaseOf } from "./presentation.ts";
import type { Route } from "./store.ts";
import type { JobSummary } from "./types.ts";

export const PHASES: Phase[] = ["needs-you", "active", "waiting", "stopped", "done", "unknown"];
export const PHASE_LABELS: Record<Phase, string> = {
  "needs-you": "Need you",
  active: "Working",
  waiting: "Waiting",
  stopped: "Stopped",
  done: "Done",
  unknown: "Unknown",
};

export interface RepositoryCard {
  key: string | null;
  repository: string;
  /** In the dispatch configuration. */
  configured: boolean;
  /** The runner the configuration names for it (or the default); null when none. */
  configuredAgent: string | null;
  /** Runners recorded on running jobs now; empty when the last read is out of date. */
  working: string[];
  counts: Record<Phase, number>;
  /** The job to look at first: what runs now, else what needs the person; null when neither. */
  current: { job: JobSummary; kind: "working" | "needs-you" } | null;
  stale: boolean;
}

interface ConfigLike {
  repositories?: Record<string, { repository: string; agent?: string }>;
  agents?: { default?: unknown };
}

const RUNNING = new Set(["running", "verifying", "delivering", "claimed", "preparing"]);

export function repositoryCards(
  jobs: readonly JobSummary[],
  config: ConfigLike | null,
  read: { stale: boolean },
): RepositoryCard[] {
  const fallback = typeof config?.agents?.default === "string" ? config.agents.default : null;
  const cards: RepositoryCard[] = Object.entries(config?.repositories ?? {}).map(([key, r]) => ({
    key,
    repository: r.repository,
    configured: true,
    configuredAgent: r.agent ?? fallback,
    working: [],
    counts: Object.fromEntries(PHASES.map((p) => [p, 0])) as Record<Phase, number>,
    current: null,
    stale: read.stale,
  }));
  for (const j of jobs) {
    let card = cards.find((c) => c.repository === j.repository);
    if (!card) {
      card = {
        key: null,
        repository: j.repository,
        configured: false,
        configuredAgent: null,
        working: [],
        counts: Object.fromEntries(PHASES.map((p) => [p, 0])) as Record<Phase, number>,
        current: null,
        stale: read.stale,
      };
      cards.push(card);
    }
    card.counts[phaseOf(j, jobs)] += 1;
    if (!read.stale && RUNNING.has(j.state) && j.agent && !card.working.includes(j.agent))
      card.working.push(j.agent);
  }
  // The newest running job (never from an out-of-date read), else the inbox's most urgent one.
  const urgent = inbox(jobs);
  for (const card of cards) {
    const running = read.stale
      ? undefined
      : jobs
          .filter(
            (j) =>
              j.repository === card.repository &&
              RUNNING.has(j.state) &&
              phaseOf(j, jobs) === "active",
          )
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    const next = urgent.find((i) => i.job.repository === card.repository)?.job;
    card.current = running
      ? { job: running, kind: "working" }
      : next
        ? { job: next, kind: "needs-you" }
        : null;
  }
  return cards;
}

export interface InboxGroup {
  category: InboxCategory;
  total: number;
  items: InboxItem[];
  hidden: number;
}
export const CATEGORY_LABELS: Record<InboxCategory, string> = {
  approval: "Approvals",
  question: "Questions",
  blocked: "Stopped",
  checks: "Failed checks",
  review: "Ready for review",
};

/** The inbox (already in urgency order) as groups of at most `size` rows each. */
export function inboxGroups(items: readonly InboxItem[], size: number): InboxGroup[] {
  const groups: InboxGroup[] = [];
  for (const item of items) {
    let g = groups.find((x) => x.category === item.category);
    if (!g) {
      g = { category: item.category, total: 0, items: [], hidden: 0 };
      groups.push(g);
    }
    g.total += 1;
    if (g.items.length < size) g.items.push(item);
    else g.hidden += 1;
  }
  return groups;
}

// ── The one next step (issue #223, R1) ───────────────────────────────────────────────────────

/** Where an action leads: a screen, the pull request in the browser, or the dispatcher's start. */
export type Go = Route | "pull" | "start" | "focus";
export interface RowAction {
  label: string;
  icon: string;
  go: Exclude<Go, "start" | "focus">;
}
/** The one action that moves a job on, by why it needs the person: a row and the focus view say the same. */
export function rowAction(category: InboxCategory | undefined, jobId: string): RowAction | null {
  const job: Route = { name: "job", jobId };
  switch (category) {
    case "approval":
      return {
        label: "Review approval",
        icon: "i-lucide-shield-check",
        go: { name: "approval", jobId },
      };
    case "question":
      return { label: "Answer", icon: "i-lucide-message-circle-question", go: job };
    case "blocked":
      return { label: "Resolve", icon: "i-lucide-triangle-alert", go: job };
    case "checks":
      return { label: "See checks", icon: "i-lucide-eye", go: job };
    case "review":
      return { label: "Open PR", icon: "i-lucide-git-pull-request", go: "pull" };
    default:
      return null;
  }
}
const STATE: Record<InboxCategory, BlockState> = {
  approval: "needs-input",
  question: "needs-input",
  blocked: "blocked",
  checks: "failed",
  review: "complete",
};

export interface Step {
  block: Block;
  go: Record<string, Go>;
}
export interface OverviewFacts {
  inbox: readonly InboxItem[];
  configured: boolean;
  stale: boolean;
  /** The dispatcher's state. */
  runtime: string;
  /** Unfinished work of this window, newest kind first: a specification, a draft beside findings. */
  drafts: { id: string; label: string; detail: string; route: Route }[];
  /** The queue has any job at all. */
  jobs: boolean;
  /** The repository opened last. */
  last: { name: string; route: Route } | null;
}
export const refOf = (j: JobSummary) => `#${j.issue ?? "?"} ${j.ticket ?? ""}`.trim();

/** The same with the first item left to the step above it: one record is not two rows. */
export const without = (items: readonly InboxItem[], jobId: string | null | undefined) =>
  jobId ? items.filter((i) => i.job.jobId !== jobId) : [...items];

/**
 * What helps most now, from what was read: what waits for the person, then a dispatcher that ended
 * by itself, then the person's own unfinished work, then the place they were. Null when none of it is known.
 */
export function overviewStep(f: OverviewFacts): Step | null {
  const resume = f.drafts.map((d) => action(d.id, d.label, { icon: "i-lucide-file-text" }));
  const go: Record<string, Go> = Object.fromEntries(f.drafts.map((d) => [d.id, d.route]));
  const top = f.inbox[0];
  const move = top && rowAction(top.category, top.job.jobId);
  if (top && move) {
    const { job } = top;
    return {
      block: {
        id: "overview",
        role: "attention",
        state: top.status.label.state ?? STATE[top.category],
        label: `${refOf(job)}: ${top.status.label.text.toLowerCase()}`,
        detail: top.status.reason?.summary ?? top.status.headline,
        source: { repositoryId: job.repository, recordId: job.jobId, trust: "engine" },
        primaryAction: action("item", move.label, {
          icon: move.icon,
          needsAuthorisation: top.category === "approval",
        }),
        secondaryActions: [
          ...(f.inbox.length > 1
            ? [action("focus", "One at a time", { icon: "i-lucide-eye" })]
            : []),
          ...resume,
        ],
        ...(f.stale
          ? { staleReason: "From the last read that worked. The queue could not be read since." }
          : {}),
      },
      go: { ...go, item: move.go, focus: "focus" },
    };
  }
  if (f.configured && f.runtime === "crashed")
    return {
      block: {
        id: "overview",
        role: "recovery",
        state: "failed",
        label: "The dispatcher stopped unexpectedly",
        detail: f.jobs
          ? "It is not restarted by itself. Look at the jobs below first, then start it again."
          : "It is not restarted by itself.",
        primaryAction: action("start", "Start listening", { icon: "i-lucide-play" }),
        secondaryActions: resume,
      },
      go: { ...go, start: "start" },
    };
  const [first] = f.drafts;
  if (first)
    return {
      block: {
        id: "overview",
        role: "handoff",
        state: "idle",
        label: first.label,
        detail: first.detail,
        source: { repositoryId: "", trust: "window" },
        primaryAction: action(first.id, "Open the draft", { icon: "i-lucide-file-text" }),
        secondaryActions: resume.slice(1),
      },
      go,
    };
  // A queue that was not read says nothing about what is next.
  if (f.stale) return null;
  if (f.configured && f.runtime === "stopped")
    return {
      block: {
        id: "overview",
        role: "action",
        state: "idle",
        label: "The dispatcher is not listening",
        detail: "Nothing needs you. Start it to find new work; you still approve each job.",
        primaryAction: action("start", "Start listening", { icon: "i-lucide-play" }),
        secondaryActions: f.last ? [action("last", `Open ${f.last.name}`)] : [],
      },
      go: { start: "start", ...(f.last ? { last: f.last.route } : {}) },
    };
  // Listening, and nothing waits: that is said by the empty list, and no task is made up.
  if (!f.configured && f.last)
    return {
      block: {
        id: "overview",
        role: "handoff",
        state: "idle",
        label: f.last.name,
        detail: "The repository you were in last. Audit it, read its rules, search its decisions.",
        primaryAction: action("last", "Open repository", { icon: "i-lucide-folder-git-2" }),
      },
      go: { last: f.last.route },
    };
  return null;
}
