/**
 * The front page of a repository (issue #223): six things to do, each with what is known now and
 * nothing more, and the one step that helps most. Pure. A count is given only when it was read; there
 * is no score, and none of it needs the dispatcher.
 */

import { RUN_LABEL, type Run } from "./audits.ts";
import { action, type Block } from "./blocks.ts";
import type { PolicyFile } from "./governance.ts";
import { rulesFrom, standing } from "./governance.ts";
import { type Label, shortTime } from "./model.ts";
import { domainsOf, validationCommands } from "./policyDraft.ts";
import type { Route } from "./store.ts";
import type { Onboarding } from "./types.ts";

export interface Task {
  id: "health" | "governance" | "architecture" | "knowledge" | "validation" | "capabilities";
  label: string;
  icon: string;
  /** The verb of its one action. */
  verb: string;
  state: Label | null;
  detail: string;
  target: { tab: string; focus?: string } | { route: Route };
}
export interface Facts {
  key: string | null;
  handle: string | null;
  policies: Record<string, PolicyFile>;
  /** undefined: not read. */
  audit: Run | null | undefined;
  onboarding: Onboarding | null;
  /** The bundled engine has audits. */
  audits: boolean;
  /** The bundled engine has one reviewed setup plan (issue #241). */
  setup?: boolean;
  /** How many of its jobs need the person. */
  waiting?: number;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const at = (f: Facts): Partial<Route> =>
  f.key ? { repositoryKey: f.key } : f.handle ? { handle: f.handle } : {};
export const findingsOf = (run: Pick<Run, "counts">) =>
  Object.entries(run.counts)
    .filter(([severity]) => severity !== "info")
    .reduce((n, [, count]) => n + count, 0);

export function health(
  f: Pick<Facts, "audits" | "audit">,
): Pick<Task, "state" | "detail" | "verb"> {
  if (!f.audits)
    return {
      verb: "Open",
      state: { text: "Not available", tone: "neutral" },
      detail: "This version's engine has no audits.",
    };
  if (f.audit === undefined) return { verb: "Open", state: null, detail: "Not read yet" };
  if (f.audit === null)
    return {
      verb: "Run audit",
      state: { text: "Not audited", tone: "neutral" },
      detail: "Fixed checks of one commit, usually seconds",
    };
  const n = findingsOf(f.audit);
  const when = `${shortTime(f.audit.startedAt)} · ${f.audit.commit.slice(0, 7)}`;
  if (f.audit.state === "running") return { verb: "Watch", state: RUN_LABEL.running, detail: when };
  if (!f.audit.hasReport)
    return { verb: "Open", state: RUN_LABEL[f.audit.state], detail: `${when} · no report` };
  const older = f.audit.current ? "" : " · an older commit";
  if (n > 0)
    return {
      verb: "Review",
      state: { text: plural(n, "finding"), tone: "warn" },
      detail: `${when}${older}`,
    };
  // No finding is good news only for what was looked at.
  return f.audit.state === "completed" && f.audit.current
    ? { verb: "Open", state: { text: "No finding", tone: "ok" }, detail: when }
    : {
        verb: "Open",
        state: f.audit.current
          ? { text: "Incomplete", tone: "warn" }
          : { text: "Out of date", tone: "warn", state: "stale" },
        detail: `${when} · nothing found in what was checked`,
      };
}

export function tasks(f: Facts): Task[] {
  const files = Object.values(f.policies);
  /** A file that says nothing usable is no answer to "how many": it is never "none". */
  const bad = (p: PolicyFile | undefined) => Boolean(p && (p.unread || p.problem));
  const unreadable: Label = { text: "Not readable", tone: "error" };
  const why = (p: PolicyFile | undefined) => `${p?.path}: ${p?.unread ?? p?.problem}`;
  const broken = files.find(bad);
  const read = files.length > 0;
  const config = f.policies.config;
  const architecture = f.policies.architecture;
  const rules = rulesFrom(files);
  const changed = files.filter((p) => ["warn", "error"].includes(standing(p).label.tone));
  const commands = config?.value ? validationCommands(config.value) : [];
  const domains = architecture?.value ? domainsOf(architecture.value) : [];
  const capable = (f.onboarding?.capabilities ?? []).filter((c) => c.status === "active").length;
  return [
    {
      id: "health",
      label: "Health",
      icon: "i-lucide-heart-pulse",
      ...health(f),
      target: { route: { name: "health", ...at(f) } },
    },
    {
      id: "governance",
      label: "Governance",
      icon: "i-lucide-scale",
      verb: rules.length ? "Inspect" : "Set up",
      state: !read
        ? null
        : broken
          ? unreadable
          : rules.length
            ? { text: plural(rules.length, "rule"), tone: "info" }
            : { text: "No rules", tone: "neutral" },
      detail: !read
        ? "Not read yet"
        : broken
          ? why(broken)
          : changed.length
            ? `${changed[0]?.path}: ${standing(changed[0]).label.text.toLowerCase()}`
            : rules.length
              ? "Where each comes from, and what runs it"
              : "The repository has no Comforge policy",
      target: { tab: "governance" },
    },
    {
      id: "architecture",
      label: "Architecture",
      icon: "i-lucide-network",
      verb: "Explore",
      state: !architecture
        ? null
        : bad(architecture)
          ? unreadable
          : domains.length
            ? { text: plural(domains.length, "domain"), tone: "info" }
            : { text: "No policy", tone: "neutral" },
      detail: !architecture
        ? "Not read yet"
        : bad(architecture)
          ? why(architecture)
          : domains.length
            ? "Who imports whom, from the source"
            : "Name the domains to see their imports",
      target: { tab: "architecture" },
    },
    {
      id: "knowledge",
      label: "Knowledge",
      icon: "i-lucide-book-open",
      verb: "Search",
      state: null,
      detail: "Committed decisions, reports and guides",
      target: { route: { name: "knowledge", ...at(f) } },
    },
    {
      id: "validation",
      label: "Validation",
      icon: "i-lucide-flask-conical",
      verb: "Inspect",
      state: !config
        ? null
        : bad(config)
          ? unreadable
          : commands.length
            ? { text: plural(commands.length, "check"), tone: "info" }
            : { text: "None declared", tone: "neutral" },
      detail: !config
        ? "Not read yet"
        : bad(config)
          ? why(config)
          : commands.length
            ? commands
                .map((c) => c.name)
                .slice(0, 4)
                .join(", ")
            : "No command must pass before delivery",
      target: f.key ? { tab: "readiness" } : { tab: "governance", focus: "validation" },
    },
    {
      id: "capabilities",
      label: "Capabilities",
      icon: "i-lucide-blocks",
      verb: "Review",
      state: !f.onboarding
        ? null
        : { text: `${capable} active`, tone: capable ? "info" : "neutral" },
      detail: f.key ? "What an agent may do here" : "Skills, hooks and tools that are set up",
      target: f.key ? { tab: "capabilities" } : { tab: "governance", focus: "setup" },
    },
  ];
}

export interface NextStep {
  title: string;
  why: string;
  action: string;
  icon: string;
  do: "audit" | "health" | "governance" | "setup";
}
/** The same as a block. With everything read and nothing to do, that is said, and no button is made up for it. */
export function stepBlock(f: Facts, pending: boolean, busy: boolean): Block | null {
  const s = nextStep(f);
  const run = f.audit;
  const source = {
    repositoryId: f.key ?? f.handle ?? "",
    trust: "engine" as const,
    ...(run ? { recordId: run.runId, snapshotId: run.commit, observedAt: run.startedAt } : {}),
  };
  if (s)
    return {
      id: "next",
      role: s.do === "health" ? "attention" : "action",
      state: s.do === "health" ? "needs-input" : run && !run.current ? "stale" : "idle",
      label: s.title,
      detail: s.why,
      source,
      primaryAction: action(s.do, s.action, {
        icon: s.icon,
        pending,
        ...(busy
          ? {
              availability: "unavailable" as const,
              reason: "Another audit is running, or the folder is still being read.",
            }
          : {}),
      }),
    };
  if (run?.state === "completed" && run.current && f.onboarding) {
    const open =
      f.onboarding.state !== "ready-governed" ||
      (f.waiting ?? 0) > 0 ||
      Object.values(f.policies).some(
        (p) => p.unread || ["warn", "error"].includes(standing(p).label.tone),
      );
    return {
      id: "next",
      role: "status",
      state: "complete",
      label: open ? "The newest audit found nothing" : "Nothing needs doing here",
      detail: open
        ? "What is still open here is said below."
        : "The newest commit was audited and its checks reported nothing. What was not checked is under Health.",
      source,
    };
  }
  return null;
}
/** The one next step, from what was read. Null while that is not known: nothing is guessed. */
export function nextStep(f: Facts): NextStep | null {
  if (f.audits && f.audit === undefined) return null;
  // Nothing is set up and nothing was looked at: the setup has the first audit in it, and can be left.
  if (f.setup && f.onboarding?.state === "uninitialized" && f.audit === null)
    return {
      title: "Set up this repository, or only look at it",
      why: "See what is here, choose where to start, and read the exact files before anything is written. A first audit is part of it.",
      action: "Start",
      icon: "i-lucide-arrow-right",
      do: "setup",
    };
  if (f.audits && f.audit === null)
    return {
      title: "Look at this commit",
      why: "A quick audit reads it with fixed checks. It runs nothing of the repository, changes nothing and needs no account.",
      action: "Run quick audit",
      icon: "i-lucide-scan-search",
      do: "audit",
    };
  if (f.audit && !f.audit.current && f.audit.state !== "running")
    return {
      title: "The last audit is about an older commit",
      why: `${f.audit.ref} has moved since ${f.audit.commit.slice(0, 7)}.`,
      action: "Audit this commit",
      icon: "i-lucide-scan-search",
      do: "audit",
    };
  if (f.audit && findingsOf(f.audit) > 0)
    return {
      title: `${plural(findingsOf(f.audit), "finding")} to look at`,
      why: "Each has its place in the source. Most can become a specification you edit.",
      action: "Review findings",
      icon: "i-lucide-arrow-right",
      do: "health",
    };
  if (f.onboarding?.state === "uninitialized")
    return {
      title: "Give the repository rules of its own",
      why: "Proposed from its structure. You see the exact files before anything is written.",
      action: "Preview setup",
      icon: "i-lucide-arrow-right",
      do: f.setup ? "setup" : "governance",
    };
  return null;
}
