/**
 * The command palette's items: places to go, never actions to take. Every item is a route of
 * this window; anything that writes (approve, publish, attach, apply) happens on its own screen,
 * through its own review and native confirmation. Pure, tested as a table.
 */
import type { Route } from "./store.ts";
import type { JobSummary } from "./types.ts";

export interface Command {
  id: string;
  group: "Go to" | "Create" | "Repositories" | "Executions" | "Knowledge";
  label: string;
  hint: string | null;
  target: Route;
}

const PLACES: Command[] = [
  {
    id: "go:inbox",
    group: "Go to",
    label: "Overview",
    hint: "What needs you",
    target: { name: "inbox" },
  },
  {
    id: "go:workflows",
    group: "Go to",
    label: "Workflows",
    hint: "The lifecycle every job follows, per repository",
    target: { name: "workflows" },
  },
  {
    id: "go:jobs",
    group: "Go to",
    label: "Executions",
    hint: "Every job and its stages",
    target: { name: "jobs" },
  },
  {
    id: "go:knowledge",
    group: "Go to",
    label: "Knowledge",
    hint: "Search committed decisions and reports",
    target: { name: "knowledge" },
  },
  {
    id: "go:health",
    group: "Go to",
    label: "Repository Health",
    hint: "Audit a repository, findings with evidence",
    target: { name: "health" },
  },
  {
    id: "go:repositories",
    group: "Go to",
    label: "Repositories",
    hint: "Setup, policies and dispatch routing",
    target: { name: "repositories" },
  },
  {
    id: "go:settings",
    group: "Go to",
    label: "Settings",
    hint: "General, notifications, updates, advanced",
    target: { name: "settings" },
  },
  {
    id: "new:spec",
    group: "Create",
    label: "New specification",
    hint: "Write, review and publish",
    target: { name: "new" },
  },
];

const norm = (s: string) => s.toLowerCase().normalize("NFKD");

/** Whether every word of the query appears in the text, in any order. */
export function matches(query: string, text: string): boolean {
  const hay = norm(text);
  return norm(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

export function commands(
  query: string,
  context: { repositories: { key: string; repository: string }[]; jobs: readonly JobSummary[] },
  limit = 12,
): Command[] {
  const q = query.trim();
  const repos: Command[] = context.repositories.map((r) => ({
    id: `repo:${r.key}`,
    group: "Repositories",
    label: r.repository,
    hint: r.key,
    target: { name: "repository", repositoryKey: r.key },
  }));
  const jobs: Command[] = [...context.jobs]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((j) => ({
      id: `job:${j.jobId}`,
      group: "Executions",
      label: `${j.ticket ?? `#${j.issue ?? "?"}`} · ${j.repository}`,
      hint: j.state.replaceAll("_", " "),
      target: { name: "job", jobId: j.jobId },
    }));
  const all = [...PLACES, ...repos, ...jobs];
  const found = q
    ? all.filter((c) => matches(q, `${c.label} ${c.hint ?? ""} ${c.group}`))
    : [...PLACES, ...repos.slice(0, 3), ...jobs.slice(0, 3)];
  // A query can always become a knowledge search: a place to go, with the words filled in.
  if (q.length >= 2 && q.length <= 200 && !q.startsWith("-"))
    found.push({
      id: "knowledge:query",
      group: "Knowledge",
      label: `Search knowledge for “${q}”`,
      hint: null,
      target: { name: "knowledge", query: q },
    });
  return found.slice(0, limit);
}
