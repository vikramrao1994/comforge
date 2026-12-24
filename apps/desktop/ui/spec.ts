/**
 * A new specification, as the window keeps and judges it before the engine does. The engine's
 * `spec publish` is the authority: it canonicalizes and digests the text, checks the ticket
 * against the repository's own pattern, refuses unsafe text and a missing capability, and answers
 * a second publication of the same text from GitHub. Everything here is the person's draft, its
 * field errors, and the words for each state: pure functions, tested as tables.
 */

/** Starting text only: the engine sees a ticket, a title and a body, not a "type". */
export const TEMPLATES = {
  feature: {
    label: "Feature",
    body: "## Objective\n\n\n## Scope\n\n- \n\n## Out of scope\n\n- \n\n## Acceptance\n\n- [ ] \n\n## Validation\n\n- \n",
  },
  bug: {
    label: "Bug",
    body: "## Problem\n\n\n## Steps to reproduce\n\n1. \n\n## Expected\n\n\n## Actual\n\n\n## Acceptance\n\n- [ ] A test reproduces the problem and passes with the fix\n",
  },
  refactor: {
    label: "Refactor",
    body: "## Motivation\n\n\n## Change\n\n\n## Behaviour that must not change\n\n- \n\n## Acceptance\n\n- [ ] Existing tests pass unchanged\n",
  },
  research: {
    label: "Research",
    body: "## Question\n\n\n## Sources to consult\n\n- \n\n## Deliverable\n\n\n## Out of scope\n\n- Changes to production code\n",
  },
  audit: {
    label: "Audit",
    body: "## Objective\n\n\n## What to audit\n\n- \n\n## Evidence required\n\n- file:line or a recorded test for each finding\n\n## Deliverable\n\n- A report with findings by severity\n",
  },
} as const;
export type TemplateId = keyof typeof TEMPLATES;

export interface SpecDraft {
  repositoryKey: string | null;
  template: TemplateId;
  ticket: string;
  title: string;
  body: string;
  /** Replace the specification on this issue instead of opening a new one. */
  replaceIssue: number | null;
  /** For the files attached after publication. */
  purpose: "input" | "evidence" | "reference";
  note: string;
  savedAt: string | null;
  /** Issue #223: what the draft was written from, for a prompt: a commit and the repository's name. */
  commit?: string | null;
  repositoryName?: string | null;
}

export const emptyDraft = (template: TemplateId = "feature"): SpecDraft => ({
  repositoryKey: null,
  template,
  ticket: "",
  title: "",
  body: TEMPLATES[template].body,
  replaceIssue: null,
  purpose: "input",
  note: "",
  savedAt: null,
});

const DRAFT_KEY = "comforge.desktop.spec-draft.v1";

/** The draft survives a closed window or a failed publication; it holds no secret and no path. */
export function loadDraft(
  storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage,
): SpecDraft | null {
  try {
    const raw = storage?.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<SpecDraft>;
    if (typeof d !== "object" || d === null) return null;
    const template = (Object.keys(TEMPLATES) as TemplateId[]).includes(d.template as TemplateId)
      ? (d.template as TemplateId)
      : "feature";
    return {
      ...emptyDraft(template),
      repositoryKey: typeof d.repositoryKey === "string" ? d.repositoryKey : null,
      ticket: typeof d.ticket === "string" ? d.ticket.slice(0, 40) : "",
      title: typeof d.title === "string" ? d.title.slice(0, 256) : "",
      body: typeof d.body === "string" ? d.body.slice(0, 60_000) : TEMPLATES[template].body,
      replaceIssue:
        typeof d.replaceIssue === "number" && d.replaceIssue > 0 ? d.replaceIssue : null,
      purpose: d.purpose === "evidence" || d.purpose === "reference" ? d.purpose : "input",
      note: typeof d.note === "string" ? d.note.slice(0, 500) : "",
      savedAt: typeof d.savedAt === "string" ? d.savedAt : null,
      commit: typeof d.commit === "string" && /^[0-9a-f]{40,64}$/.test(d.commit) ? d.commit : null,
      repositoryName: typeof d.repositoryName === "string" ? d.repositoryName.slice(0, 200) : null,
    };
  } catch {
    return null;
  }
}

export function saveDraft(
  draft: SpecDraft,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage,
): SpecDraft {
  const saved = { ...draft, savedAt: new Date().toISOString() };
  storage?.setItem(DRAFT_KEY, JSON.stringify(saved));
  return saved;
}

export function clearDraft(
  storage: Pick<Storage, "removeItem"> | undefined = globalThis.localStorage,
): void {
  storage?.removeItem(DRAFT_KEY);
}

/** Whether the draft says anything beyond its template. */
export const isDirty = (d: SpecDraft) =>
  d.ticket.trim() !== "" || d.title.trim() !== "" || d.body !== TEMPLATES[d.template].body;

export type FieldErrors = Partial<
  Record<"repository" | "ticket" | "title" | "body" | "note", string>
>;

/** The checks the engine will make anyway, said at the field, before anything is sent. */
export function validateDraft(d: SpecDraft): FieldErrors {
  const e: FieldErrors = {};
  if (!d.repositoryKey) e.repository = "Choose the repository the specification belongs to.";
  if (!/^[A-Za-z][A-Za-z0-9]{0,23}-[0-9]{1,9}$/.test(d.ticket.trim()))
    e.ticket =
      "A ticket id is letters, a dash and a number, such as WIDGET-42; the repository's own pattern is checked when you review.";
  const title = d.title.trim();
  if (!title) e.title = "Give it a title.";
  else if (title.length > 256) e.title = "At most 256 characters.";
  else if (title.startsWith("-") || /[\r\n]/.test(title))
    e.title = "One line that does not start with a dash.";
  if (!d.body.trim()) e.body = "The specification needs a body.";
  else if (d.body.length > 60_000) e.body = `At most 60 000 characters (now ${d.body.length}).`;
  else if (d.body === TEMPLATES[d.template].body)
    e.body = "Write the specification: the template is only a starting point.";
  if (d.note && (d.note.startsWith("-") || /[\r\n]/.test(d.note) || d.note.length > 500))
    e.note = "One line of at most 500 characters that does not start with a dash.";
  return e;
}

/**
 * The flow, as the window shows it. Each state names only what the engine has answered:
 * `published` only after the engine said it created or replaced the issue, `unknown` when the
 * answer was lost (never sent again: the next dry run finds what GitHub has).
 */
export type Stage =
  | { name: "edit" }
  | { name: "checking" }
  | { name: "review"; plan: import("./types.ts").SpecPlan; planId: string; digest: string }
  | { name: "publishing"; plan: import("./types.ts").SpecPlan }
  | { name: "published"; issue: number; replayed: boolean; ticket: string; digest: string }
  | { name: "unknown"; ticket: string }
  | { name: "stale"; reason: string };

/** The publication's outcome in words, from the engine's answer. */
export function publishedWords(
  action: string | undefined,
  issue: number | null | undefined,
): { title: string; detail: string } {
  const n = issue ? `#${issue}` : "the issue";
  if (action === "replayed")
    return {
      title: `Already published as ${n}`,
      detail: "GitHub already has this exact specification; nothing was sent again.",
    };
  if (action === "update")
    return {
      title: `Specification replaced on ${n}`,
      detail: "Read back from GitHub with its new digest.",
    };
  return {
    title: `Published as ${n}`,
    detail:
      "Read back from GitHub. It is not authorized: approving its execution is a separate decision.",
  };
}

/** Errors the window can say something specific about; the rest are shown as the engine said them. */
export function refusalWords(code: string): string | null {
  switch (code) {
    case "policy-denied":
      return "This repository's trusted configuration does not let this credential publish here (it needs the issues:create capability). That is the owner's decision; nothing was sent.";
    case "authorization-required":
      return "This repository requires the owner's authorization for publications. Paste the owner's signed grant for this exact text below, or publish from the CLI.";
    case "config-invalid":
      return "This repository's trusted configuration has no specification section, so it cannot publish specifications.";
    case "credential-missing":
      return "No GitHub credential is available to the engine for this repository. Sign in with the GitHub CLI, then review again.";
    case "plan-stale":
    case "plan-expired":
    case "plan-unknown":
      return "The text or the issue changed since your review. Review it again; your draft is kept.";
    case "engine-timeout":
    case "engine-lost":
      return "The answer did not arrive, so whether GitHub was written is unknown. It is never sent again by itself: check what GitHub has.";
    default:
      return null;
  }
}

/** File sizes in the words a person reads. */
export function bytesText(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * A knowledge section added to the draft as a citation: the path, the lines, the commit and the
 * content id, and the snippet quoted as text. The person chooses to add it; nothing is added
 * by itself, and the quoted text stays the repository's, not an instruction.
 */
export function citation(hit: {
  path: string;
  title: string;
  lines: { start: number; end: number };
  commit: string | null;
  contentOid: string;
  snippet: string;
}): string {
  const where = `${hit.path}:${hit.lines.start}-${hit.lines.end}`;
  const at = hit.commit ? ` at ${hit.commit.slice(0, 12)}` : " (uncommitted)";
  const quote = hit.snippet.replace(/\s+/g, " ").trim().slice(0, 300).replace(/`/g, "'");
  return `\n> ${quote}\n\nSource: \`${where}\`${at}, content ${hit.contentOid.slice(0, 12)} — ${hit.title}\n`;
}
