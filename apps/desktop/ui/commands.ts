/**
 * The command palette's items: places to go, never actions to take. Every item is a route of
 * this window; anything that writes (approve, publish, attach, apply) happens on its own screen,
 * through its own review and native confirmation. Pure, tested as a table.
 */
import type { Route } from "./store.ts";
import type { JobSummary } from "./types.ts";

export interface Command {
  id: string;
  group: "Here" | "Go to" | "Create" | "Repositories" | "Executions" | "Knowledge";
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

/** The repository the person is in, by key or by the handle of its folder. */
export interface Here {
  key: string | null;
  handle: string | null;
  name: string;
}
/**
 * What can be started from here (issue #223), each a place where it is reviewed first: an audit opens
 * with its plan, a rule or a picture is only read.
 */
function around(here: Here): Command[] {
  const at: Pick<Route, "repositoryKey" | "handle"> = here.key
    ? { repositoryKey: here.key }
    : { handle: here.handle ?? "" };
  const to = (id: string, label: string, hint: string, target: Route): Command => ({
    id: `here:${id}`,
    group: "Here",
    label,
    hint,
    target,
  });
  return [
    to("audit", `Audit ${here.name}`, "Choose the checks, see the plan", {
      name: "health",
      ...at,
      query:
        "audit:documentation,architecture,validation,security,agent-readiness,maintainability,performance",
    }),
    to("findings", `Findings of ${here.name}`, "The newest audit", { name: "health", ...at }),
    to("focus", `Findings of ${here.name}, one at a time`, "The newest audit, item by item", {
      name: "health",
      ...at,
      query: "focus",
    }),
    to("rules", `Rules of ${here.name}`, "What each does and what runs it", {
      name: "repository",
      ...at,
      query: "governance",
    }),
    to("architecture", `Architecture of ${here.name}`, "Who imports whom", {
      name: "repository",
      ...at,
      query: "architecture",
    }),
    to("validation", `Checks of ${here.name}`, "The declared validation commands", {
      name: "repository",
      ...at,
      query: "governance:validation",
    }),
    to("knowledge", `Search ${here.name}`, "Decisions, reports and guides", {
      name: "knowledge",
      ...at,
    }),
  ];
}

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
  context: {
    repositories: { key: string; repository: string }[];
    jobs: readonly JobSummary[];
    local?: { handle: string; name: string }[];
    here?: Here | null;
    /** How many jobs need the person. */
    waiting?: number;
  },
  limit = 18,
): Command[] {
  const q = query.trim();
  const repos: Command[] = context.repositories.map((r) => ({
    id: `repo:${r.key}`,
    group: "Repositories",
    label: r.repository,
    hint: r.key,
    target: { name: "repository", repositoryKey: r.key },
  }));
  const local: Command[] = (context.local ?? []).map((l) => ({
    id: `local:${l.handle}`,
    group: "Repositories",
    label: l.name,
    hint: "on this computer",
    target: { name: "repository", handle: l.handle },
  }));
  repos.push(...local);
  const here = context.here ? around(context.here) : [];
  const jobs: Command[] = [...context.jobs]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((j) => ({
      id: `job:${j.jobId}`,
      group: "Executions",
      label: `${j.ticket ?? `#${j.issue ?? "?"}`} · ${j.repository}`,
      hint: j.state.replaceAll("_", " "),
      target: { name: "job", jobId: j.jobId },
    }));
  const waiting: Command[] = context.waiting
    ? [
        {
          id: "here:next",
          group: "Here",
          label: "What needs you, one at a time",
          hint: `${context.waiting} waiting`,
          target: { name: "inbox", query: "focus" },
        },
      ]
    : [];
  const all = [...waiting, ...here, ...PLACES, ...repos, ...jobs];
  const found = q
    ? all.filter((c) => matches(q, `${c.label} ${c.hint ?? ""} ${c.group}`))
    : [...waiting, ...here, ...PLACES, ...repos.slice(0, 3), ...jobs.slice(0, 3)];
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
