import { z } from "zod";

/**
 * Task intent: which kind of engineering task a request is, and where an agent should start.
 *
 * Deterministic and local: whole-phrase cues per class, scored and ranked, with an explicit
 * ambiguous and an explicit unclassified outcome. No model or embedding call. It recommends;
 * it never grants, never selects a tool for the agent, and never turns a read into a write. A
 * repository may add cues, replace a class's entry points, or add classes through the
 * `intents` section of its routing manifest; the generic classes below are the fallback.
 *
 * The recommendation always names when NOT to use the Comforge entry point: direct code
 * questions are answered fastest with the agent's own search, read and git.
 */

export const INTENT_SCHEMA = "comforge-intent/v1";

export const IntentClassSchema = z
  .object({
    label: z.string().min(1).max(80),
    /** Whole phrases (normalized like routing triggers) that indicate the class. */
    cues: z.array(z.string().min(2).max(80)).max(100),
    /** Where to start: CLI commands and the equivalent MCP tools, in order. */
    start: z.array(z.string().min(1).max(200)).min(1).max(6),
    /** The MCP tool set that covers the class, when the client starts one per task kind. */
    toolset: z
      .enum(["knowledge", "investigation", "review", "execution", "maintenance"])
      .nullable(),
    /** When the Comforge entry point is the wrong tool for this class. */
    notFor: z.string().min(1).max(300),
    /** What to check after the first answer: evidence is a lead, not a conclusion. */
    verify: z.string().min(1).max(300),
  })
  .strict();
export type IntentClass = z.infer<typeof IntentClassSchema>;

/** Generic classes. Cues are deliberately conservative: a miss falls back to native tools. */
export const DEFAULT_INTENTS: Readonly<Record<string, IntentClass>> = {
  history: {
    label: "Decisions and history",
    cues: [
      "why was",
      "why were",
      "why did",
      "why do we",
      "why does",
      "why is",
      "decision",
      "decided",
      "chose",
      "choose",
      "rejected",
      "alternative",
      "alternatives",
      "rationale",
      "trade off",
      "tradeoff",
      "history of",
      "evolution",
      "evolved",
      "introduced",
      "superseded",
      "prior attempt",
      "previous attempt",
      "post mortem",
      "postmortem",
      "lessons learned",
      "adr",
      "audit",
      "report say",
      "report says",
      "report found",
    ],
    start: [
      'comforge knowledge search "<topic>" (MCP: comforge_knowledge_search)',
      "comforge knowledge get --path P --section H (MCP: comforge_knowledge_get, mode sections)",
    ],
    toolset: "knowledge",
    notFor: "what the code does now: documents describe decisions when they were written",
    verify: "open the current source the document names; where they disagree, the code is current",
  },
  handover: {
    label: "Initiative state and handover",
    cues: [
      "resume",
      "handover",
      "hand over",
      "pick up",
      "continue the",
      "where did",
      "left off",
      "state of the initiative",
      "initiative state",
      "what is pending",
      "what remains",
      "next step",
      "next steps",
      "blocker",
      "blockers",
      "what is left",
      "status of",
      "reconstruct the state",
    ],
    start: [
      "comforge context --initiative <TICKET> when the checkout matters (MCP: comforge_context with initiative)",
      "comforge status <TICKET> for the stored summary only (MCP: comforge_status)",
    ],
    toolset: "investigation",
    notFor: "a repository without local initiative state: read its reports and git history instead",
    verify: "check the recorded head against the checkout and the evidence files the record names",
  },
  review: {
    label: "Review against a specification",
    cues: [
      "review",
      "code review",
      "against the specification",
      "against its specification",
      "acceptance criteria",
      "meets the requirements",
      "does the change",
      "pull request",
      "the diff",
      "this change",
      "regression risk",
    ],
    start: [
      "git diff and git log on the reviewed range",
      "the published specification through MCP comforge_issue, where the tracker is reachable",
      "comforge knowledge search for the change's own report or decision",
    ],
    toolset: "review",
    notFor: "line-by-line reading of the diff: use git and the editor",
    verify:
      "tie every finding to a line of the diff or a failing check, not to the change's own report",
  },
  navigation: {
    label: "Code navigation",
    cues: [
      "where is",
      "where are",
      "which function",
      "which file",
      "what calls",
      "who calls",
      "call site",
      "call sites",
      "defined",
      "definition of",
      "signature",
      "implementation of",
      "find the",
      "what does the function",
      "line number",
      "which module",
    ],
    start: ["rg, the editor's search, file reads and git log -S: the agent's own tools"],
    toolset: null,
    notFor: "Comforge adds nothing to finding code; do not search the knowledge index for symbols",
    verify: "read the definition and its callers in the current checkout",
  },
  implementation: {
    label: "Implementation",
    cues: [
      "implement",
      "add a",
      "add the",
      "fix the",
      "fix a",
      "refactor",
      "change the",
      "write a test",
      "make it",
      "build the",
      "migrate",
      "rename",
      "bug",
    ],
    start: [
      'comforge context --task "<task>" for the area\'s files and validation, where the repository has a manifest',
      "the agent's own edit, search and test tools",
      "comforge start/verify only for a governed ticket (MCP: comforge_start, comforge_verify)",
    ],
    toolset: "execution",
    notFor: "an untracked change: the lifecycle is for published tickets, not every edit",
    verify: "run the repository's validation for the area before claiming it works",
  },
  delivery: {
    label: "Delivery and recovery",
    cues: [
      "deliver",
      "publish the",
      "open the pull request",
      "completion record",
      "ship it",
      "recover",
      "uncertain write",
      "clean up",
      "cleanup",
      "after the merge",
      "merged pull request",
    ],
    start: [
      "comforge context --initiative <TICKET> first",
      "comforge deliver/recover/cleanup with --execute only after the dry run (MCP: execute:false first)",
    ],
    toolset: "maintenance",
    notFor: "anything without an owner's authorization: a recommendation is not a grant",
    verify: "read the plan of the dry run; after executing, read back what was published",
  },
};

export const IntentsSchema = z.record(
  z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  IntentClassSchema.partial().extend({
    cues: z.array(z.string().min(2).max(80)).max(100).optional(),
  }),
);

const normalize = (s: string) =>
  ` ${s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

/** The classes in force: the defaults, with a repository's additions and replacements merged. */
export function intentClasses(overrides: unknown = undefined): Record<string, IntentClass> {
  const parsed = overrides === undefined ? {} : IntentsSchema.parse(overrides);
  const out: Record<string, IntentClass> = { ...DEFAULT_INTENTS };
  for (const [id, o] of Object.entries(parsed)) {
    const base = out[id];
    const merged = base
      ? { ...base, ...o, cues: [...base.cues, ...(o.cues ?? [])] }
      : IntentClassSchema.parse(o);
    out[id] = IntentClassSchema.parse(merged);
  }
  return out;
}

export interface IntentResult {
  schema: typeof INTENT_SCHEMA;
  /** null when no class matched, or when the top classes tie. */
  class: string | null;
  confidence: "high" | "low" | "none";
  ambiguous: string[];
  matchedCues: string[];
  recommendation:
    | (Pick<IntentClass, "label" | "start" | "toolset" | "notFor" | "verify"> & { id: string })
    | null;
  /** Always present: what to do when Comforge is not the right entry point. */
  fallback: string;
}

const FALLBACK =
  "Use the agent's own search, read and git tools; Comforge is optional for this task.";

/**
 * Classifies a task. Each class scores the number of its cues found as whole phrases, weighted
 * by phrase length (a two-word cue is stronger evidence than one word). The top class wins only
 * when it scores more than 1.5 times the next; otherwise the result is ambiguous and names both.
 */
export function classifyIntent(
  task: string,
  classes: Record<string, IntentClass> = DEFAULT_INTENTS,
): IntentResult {
  const text = normalize(task);
  const scored = Object.entries(classes)
    .map(([id, c]) => {
      const matched = c.cues.filter((cue) => text.includes(normalize(cue)));
      const score = matched.reduce((a, cue) => a + normalize(cue).trim().split(" ").length, 0);
      return { id, c, matched, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const top = scored[0];
  if (!top)
    return {
      schema: INTENT_SCHEMA,
      class: null,
      confidence: "none",
      ambiguous: [],
      matchedCues: [],
      recommendation: null,
      fallback: FALLBACK,
    };
  const second = scored[1];
  // A close runner-up means the task is genuinely mixed: say so instead of guessing.
  if (second && top.score <= 1.5 * second.score)
    return {
      schema: INTENT_SCHEMA,
      class: null,
      confidence: "low",
      ambiguous: scored.filter((s) => top.score <= 1.5 * s.score).map((s) => s.id),
      matchedCues: [...top.matched, ...second.matched],
      recommendation: null,
      fallback: FALLBACK,
    };
  const { label, start, toolset, notFor, verify } = top.c;
  return {
    schema: INTENT_SCHEMA,
    class: top.id,
    confidence: top.score >= 2 && (!second || top.score >= 2 * second.score) ? "high" : "low",
    ambiguous: [],
    matchedCues: top.matched,
    recommendation: { id: top.id, label, start, toolset, notFor, verify },
    fallback: FALLBACK,
  };
}
