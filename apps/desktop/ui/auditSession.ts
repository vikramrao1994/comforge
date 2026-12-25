/**
 * What a person had chosen in Repository Health, kept across a reload of the window (issue #223, R1): the
 * run, the tab, the filter, the finding, the selection and the words of an unfinished draft. Never
 * an answer of the engine's: those are read again. In the web view's session storage, as session.ts:
 * gone when the application ends, never a file. What does not have the right shape is dropped.
 */
import type { FindingFilter, Scope, Severity } from "./audits.ts";

export type AuditTab = "findings" | "checks" | "evidence" | "history";
/** A draft being edited beside the findings: the person's words, kept until they close it. */
export interface Drafting {
  /** The run and the findings it was made from. */
  run: string;
  from: string[];
  ticket: string;
  title: string;
  body: string;
  risk: string;
  edited: boolean;
}
/** What the person had open in a repository they left: choices only, never an answer. */
export interface Left {
  open: string | null;
  tab: AuditTab;
  filter: FindingFilter;
  selected: string[];
  finding: string | null;
  drafting: Drafting | null;
  /** One finding at a time, rather than the list. */
  focus: boolean;
}

const KEY = "comforge.studio.audits.v1";
const MAX = 256 * 1024;
const MOST = 20;
const TABS: AuditTab[] = ["findings", "checks", "evidence", "history"];
const text = (v: unknown, most = 200): string => (typeof v === "string" ? v.slice(0, most) : "");
const texts = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, MOST) : [];
const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function readDraft(v: unknown): Drafting | null {
  const d = record(v);
  if (!d || !text(d.run) || !text(d.body, 60_000)) return null;
  return {
    run: text(d.run),
    from: texts(d.from),
    ticket: text(d.ticket, 40),
    title: text(d.title, 256),
    body: text(d.body, 60_000),
    risk: text(d.risk),
    edited: d.edited === true,
  };
}
function readLeft(v: unknown): Left | null {
  const l = record(v);
  if (!l) return null;
  const f = record(l.filter) ?? {};
  return {
    open: text(l.open) || null,
    tab: TABS.find((t) => t === l.tab) ?? "findings",
    filter: {
      scope: (text(f.scope, 40) || "all") as Scope | "all",
      severity: (text(f.severity, 40) || "all") as Severity | "all",
      query: text(f.query, 100),
    },
    selected: texts(l.selected),
    finding: text(l.finding) || null,
    drafting: readDraft(l.drafting),
    focus: l.focus === true,
  };
}

export function savedChoices(): Record<string, Left> {
  try {
    const all = record(JSON.parse(sessionStorage.getItem(KEY) ?? "null")) ?? {};
    return Object.fromEntries(
      Object.entries(all)
        .filter(([place]) => /^(key|local):/.test(place))
        .flatMap(([place, v]) => {
          const left = readLeft(v);
          return left ? [[place, left] as const] : [];
        }),
    );
  } catch {
    return {};
  }
}
export function saveChoices(all: Record<string, Left>): void {
  try {
    const said = JSON.stringify(all);
    if (said.length <= MAX) sessionStorage.setItem(KEY, said);
  } catch {
    // No room or no storage: a reload starts from the list.
  }
}

/** An unfinished draft beside some repository's findings, and the screen it is on. */
export function openDraft(): { title: string; repositoryKey?: string; handle?: string } | null {
  for (const [place, left] of Object.entries(savedChoices()))
    if (left.drafting?.edited) {
      const id = place.slice(place.indexOf(":") + 1);
      return {
        title: left.drafting.title,
        ...(place.startsWith("key:") ? { repositoryKey: id } : { handle: id }),
      };
    }
  return null;
}
