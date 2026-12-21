/**
 * Issue #208 §2: the overview's model. Pure, tested (ui/test/overview.test.ts).
 *
 * A repository card keeps what is configured (the agent the configuration names) apart from what
 * the queue records now (the agents of jobs that are running). Every job counts once, in its
 * phase (presentation.ts `phaseOf`: the inbox first); a count opens Executions filtered by that repository and
 * phase. "Needs you" is grouped by kind, most urgent first, a few rows each.
 */
import { type InboxCategory, type InboxItem, inbox, type Phase, phaseOf } from "./presentation.ts";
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
