import { z } from "zod";

/**
 * Task intent: which kind of engineering task a request is, and where an agent should start.
 *
 * Deterministic and local: whole-phrase cues and bounded regular-expression patterns per class,
 * scored and ranked, with explicit mixed, ambiguous and unclassified outcomes. No model or
 * embedding call, and no confidence is a probability: `high` and `low` describe the margin
 * between scores, nothing more. It recommends; it never grants, never selects a tool for the
 * agent, and never turns a read into a write. A repository may add cues and patterns, replace a
 * class's entry points, or add classes through the `intents` section of its routing manifest.
 *
 * Capability-aware: an entry point that needs local initiative state, the GitHub tracker or the
 * knowledge index is replaced by its fallback when that is known to be unavailable, and is
 * marked conditional when it is not known, so an agent is not sent into a call that can only
 * fail. Every recommendation names when the Comforge entry point is the wrong tool.
 */

export const INTENT_SCHEMA = "comforge-intent/v2";

export const NEEDS = ["state", "tracker", "knowledge"] as const;
export type Need = (typeof NEEDS)[number];

const Pattern = z
  .string()
  .min(3)
  .max(400)
  .refine((p) => {
    try {
      new RegExp(p, "u");
      return true;
    } catch {
      return false;
    }
  }, "a valid regular expression");

export const IntentClassSchema = z
  .object({
    label: z.string().min(1).max(80),
    /** Whole phrases (normalized) that indicate the class; weight = their word count. */
    cues: z.array(z.string().min(2).max(80)).max(120),
    /** Regular expressions over the normalized task (lower case, words separated by one space); weight 2 each. */
    patterns: z.array(Pattern).max(40).default([]),
    /** Where to start, in order. */
    start: z.array(z.string().min(1).max(240)).min(1).max(6),
    /** What the start needs: state (local initiative records), tracker (GitHub reads), knowledge (the index). */
    needs: z.array(z.enum(NEEDS)).max(3).default([]),
    /** Where to start instead when a need is unavailable. */
    fallback: z.array(z.string().min(1).max(240)).max(4).default([]),
    toolset: z
      .enum(["knowledge", "investigation", "review", "execution", "maintenance"])
      .nullable(),
    notFor: z.string().min(1).max(300),
    verify: z.string().min(1).max(300),
  })
  .strict();
export type IntentClass = z.infer<typeof IntentClassSchema>;
type IntentClassInput = z.input<typeof IntentClassSchema>;

const HISTORY_PATTERNS = [
  // why + a decision verb: "why did we move", "why was X dropped", "why the team chose"
  String.raw`\bwhy\b(?: \w+){0,8} (?:choose|chose|chosen|pick|picked|move|moved|switch|switched|adopt|adopted|drop|dropped|remove|removed|replace|replaced|introduce|introduced|deprecate|deprecated|disable|disabled|keep|kept|go|went|decide|decided|split|lower|lowered|raise|raised|change|changed|stop|stopped|abandon|abandoned|prefer|preferred)\b`,
  String.raw`\bwhy not\b`,
  String.raw`\b(?:reason|reasons|reasoning|thinking|motivation|rationale|justification|context|story) (?:behind|for)\b`,
  String.raw`\bwhat (?:led|motivated|prompted|drove|caused us|made us)\b`,
  String.raw`\bhow did we (?:end up|get to|arrive|come to)\b`,
  String.raw`\b(?:designs?|options?|approaches|alternatives?|candidates|libraries|tools) (?:\w+ ){0,3}(?:did we|we|were|was) (?:consider|considered|evaluate|evaluated|try|tried|weigh|weighed|compare|compared)\b`,
  String.raw`\b(?:were|was) (?:\w+ ){0,3}(?:evaluated|considered|rejected|tried)\b`,
  String.raw`\bbefore (?:settling|deciding|choosing|picking|we picked|we chose|we settled)\b`,
  String.raw`\b(?:was|were|has|have) (?:\w+ ){0,6}(?:always|ever) (?:\w+ ){0,3}(?:been|this|that|like)\b`,
  String.raw`\bwas (?:\w+ ){1,6}always\b`,
  String.raw`\b(?:changed|evolved|different|moved) (?:\w+ ){0,6}(?:over|since|in the last|in the past|across)\b`,
  String.raw`\band why\b`,
  String.raw`\b(?:over|in) the (?:last|past) (?:year|years|months|quarters?|releases)\b`,
  String.raw`\b(?:earlier|previous|prior|original|old|first|initial) (?:approach|approaches|design|designs|version|attempt|attempts|implementation|plan)\b`,
  String.raw`\bwhat did (?:we|the team|they) learn\b`,
  String.raw`\b(?:incident|postmortem|post mortem|retro|retrospective|audit|rfc|adr|design doc|investigation|spike) (?:\w+ ){0,6}(?:conclude|concluded|found|find|say|said|recommend|recommended|decide|decided|show|showed)\b`,
  String.raw`\b(?:superseded|still current|still valid|still hold|still the decision|reversed|overturned)\b`,
  String.raw`\btrade ?offs? (?:that|which|behind|of)\b`,
];

/** Generic classes. A miss is safe: the agent proceeds with its own tools. */
export const DEFAULT_INTENTS: Readonly<Record<string, IntentClass>> = {
  history: IntentClassSchema.parse({
    label: "Decisions and history",
    cues: [
      "decision",
      "decided",
      "rejected",
      "alternative",
      "alternatives",
      "rationale",
      "trade off",
      "tradeoff",
      "trade offs",
      "tradeoffs",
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
      "motivated",
      "motivation",
      "reasoning",
      "rationale behind",
    ],
    patterns: HISTORY_PATTERNS,
    start: [
      'comforge knowledge search "<topic>" (MCP: comforge_knowledge_search)',
      "comforge knowledge get --path P --section H (MCP: comforge_knowledge_get, mode sections)",
    ],
    needs: ["knowledge"],
    fallback: [
      "search the committed docs with rg and read the history with git log -S and git log --follow",
    ],
    toolset: "knowledge",
    notFor: "what the code does now: documents describe decisions when they were written",
    verify: "open the current source the document names; where they disagree, the code is current",
  }),
  handover: IntentClassSchema.parse({
    label: "Initiative state and handover",
    cues: [
      "resume",
      "handover",
      "hand over",
      "pick up",
      "picking up",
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
      "current state of",
      "take over",
      "taking over",
      "outstanding",
      "still open",
      "unfinished",
    ],
    patterns: [
      String.raw`\b(?:what|which) (?:\w+ ){0,3}(?:is|are) (?:still )?(?:done|finished|pending|blocked|outstanding|left|open|failing)\b`,
      String.raw`\bwhere (?:did|do) (?:we|they|you) (?:leave|stop|get)\b`,
      String.raw`\b(?:take|took|taking) (?:it |this |the \w+ )?over\b`,
      String.raw`\bstatus of\b`,
      String.raw`\b(?:last|latest) thing (?:done|that happened)\b`,
    ],
    start: [
      "comforge context --initiative <TICKET> when the checkout matters (MCP: comforge_context with initiative)",
      "comforge status <TICKET> for the stored summary only (MCP: comforge_status)",
    ],
    needs: ["state"],
    fallback: [
      "no local Comforge record of this work here: reconstruct it from committed reports (comforge knowledge search <TICKET>), the pull request history and git log; this is historical reconstruction, not verified live lifecycle state",
    ],
    toolset: "investigation",
    notFor:
      "a repository or ticket without local initiative state: comforge status answers not-found there",
    verify: "check the recorded head against the checkout and the evidence files the record names",
  }),
  review: IntentClassSchema.parse({
    label: "Review against a specification",
    cues: [
      "code review",
      "against the specification",
      "against its specification",
      "acceptance criteria",
      "meets the requirements",
      "satisfy",
      "satisfies",
      "does the change",
      "the diff",
      "this change",
      "regression risk",
      "ready to merge",
    ],
    patterns: [
      String.raw`^(?:please )?review\b`,
      String.raw`\breview (?:the|this|my|our|these|pr|pull|branch|diff|change|changes|commit)\b`,
      String.raw`\b(?:audit|check|look over|go over|assess|evaluate) (?:the |this |my |our )?(?:changes?|diff|branch|commits?|pr|pull request)\b`,
      String.raw`\b(?:pr|pull request) \d+\b`,
      String.raw`\bcommit range\b`,
    ],
    start: [
      "git diff and git log on the reviewed range",
      "the published specification through MCP comforge_issue, where the tracker is reachable",
      "comforge knowledge search for the change's own report or decision",
    ],
    needs: ["tracker"],
    fallback: [
      "the specification provided with the task, or the committed docs it names, with git diff for the change",
    ],
    toolset: "review",
    notFor: "line-by-line reading of the diff: use git and the editor",
    verify:
      "tie every finding to a line of the diff or a failing check, not to the change's own report",
  }),
  navigation: IntentClassSchema.parse({
    label: "Code navigation",
    cues: [
      "where is",
      "where are",
      "where s",
      "which function",
      "which file",
      "what calls",
      "who calls",
      "call site",
      "call sites",
      "callers",
      "usages",
      "defined",
      "definition of",
      "signature",
      "implementation of",
      "find the",
      "line number",
      "which module",
      "which class",
      "which package",
      "declared",
      "find usages",
      "find every",
      "find all",
    ],
    patterns: [
      String.raw`\bwhere(?: is| are|s| does| do)? (?:\w+ ){0,6}(?:defined|declared|configured|set|stored|located|implemented|live|lives|registered|wired)\b`,
      String.raw`\b(?:which|what) (?:file|module|class|function|package|component|directory|folder) (?:\w+ ){0,4}(?:defines|implements|exports|holds|contains|handles|owns|sets)\b`,
      String.raw`\b(?:find|list|show|locate) (?:me )?(?:every|all|the)? ?(?:call sites?|callers|usages?|references|uses|definition|file|files)\b`,
      String.raw`\bwhat(?:s| is)? the signature\b`,
      String.raw`\bwhat line\b`,
      String.raw`\b(?:who|what) (?:calls|imports|uses)\b`,
    ],
    start: ["rg, the editor's search, file reads and git log -S: the agent's own tools"],
    needs: [],
    fallback: [],
    toolset: null,
    notFor: "Comforge adds nothing to finding code; do not search the knowledge index for symbols",
    verify: "read the definition and its callers in the current checkout",
  }),
  implementation: IntentClassSchema.parse({
    label: "Implementation",
    cues: [
      "implement",
      "add a",
      "add the",
      "fix the",
      "fix a",
      "refactor",
      "change the",
      "make it",
      "build the",
      "migrate",
      "rename",
      "bug",
      "port the",
      "port it",
      "rewrite",
    ],
    patterns: [
      String.raw`\bwrite (?:a |an |some |the )?(?:\w+ )?(?:unit |integration |e2e |end to end )?tests?\b`,
      String.raw`^(?:fix|add|implement|refactor|rename|port|migrate|remove|delete|update|upgrade|convert|replace|extract|introduce)\b`,
    ],
    start: [
      'comforge context --task "<task>" for the area\'s files and validation, where the repository has a manifest',
      "the agent's own edit, search and test tools",
      "comforge start/verify only for a governed ticket (MCP: comforge_start, comforge_verify)",
    ],
    needs: [],
    fallback: [],
    toolset: "execution",
    notFor: "an untracked change: the lifecycle is for published tickets, not every edit",
    verify: "run the repository's validation for the area before claiming it works",
  }),
  delivery: IntentClassSchema.parse({
    label: "Delivery and recovery",
    cues: [
      "deliver",
      "delivery",
      "publish the",
      "open the pull request",
      "completion record",
      "record completion",
      "ship it",
      "recover",
      "uncertain write",
      "clean up",
      "cleanup",
      "after the merge",
      "merged pull request",
    ],
    patterns: [
      String.raw`\b(?:pr|pull request) (?:\w+ ){0,3}merged\b`,
      String.raw`\bmerged\b(?: \w+){0,4} (?:cleanup|clean up)\b`,
    ],
    start: [
      "comforge context --initiative <TICKET> first",
      "comforge deliver/recover/cleanup with --execute only after the dry run (MCP: execute:false first)",
    ],
    needs: ["state"],
    fallback: [
      "there is no local initiative to deliver here: delivery runs where the ticket was started",
    ],
    toolset: "maintenance",
    notFor: "anything without an owner's authorization: a recommendation is not a grant",
    verify: "read the plan of the dry run; after executing, read back what was published",
  }),
};

/** Pairs that are genuinely complementary: both parts are recommended, in this order. */
const MIXES: readonly [string, string][] = [
  ["history", "navigation"],
  ["history", "review"],
  ["history", "implementation"],
  ["handover", "review"],
];

export const IntentsSchema = z.record(
  z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  IntentClassSchema.partial().extend({
    cues: z.array(z.string().min(2).max(80)).max(120).optional(),
    patterns: z.array(Pattern).max(40).optional(),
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
    const merged: IntentClassInput = base
      ? {
          ...base,
          ...o,
          cues: [...base.cues, ...(o.cues ?? [])],
          patterns: [...base.patterns, ...(o.patterns ?? [])],
        }
      : (o as IntentClassInput);
    out[id] = IntentClassSchema.parse(merged);
  }
  return out;
}

/** What is known about the session: true available, false unavailable, absent unknown. */
export type Availability = Partial<Record<Need, boolean>>;

export interface Recommendation {
  id: string;
  label: string;
  start: string[];
  toolset: IntentClass["toolset"];
  notFor: string;
  verify: string;
  /** Needs known to be unavailable: the start above is already their fallback. */
  unavailable: Need[];
  /** Needs not known: the start may fail; use `ifUnavailable` instead when it does. */
  conditional: Need[];
  ifUnavailable: string[];
}

export interface IntentResult {
  schema: typeof INTENT_SCHEMA;
  /** The class, "mixed" for a complementary pair, or null (no class, or an unresolved tie). */
  class: string | null;
  /** For "mixed": the two classes, in the order their entry points are listed. */
  components: string[];
  /** The score margin, not a probability. */
  confidence: "high" | "low" | "none";
  ambiguous: string[];
  matched: string[];
  recommendation: Recommendation | null;
  /** Always present: what to do when Comforge is not the right entry point. */
  fallback: string;
}

const FALLBACK =
  "Use the agent's own search, read and git tools; Comforge is optional for this task.";

function recommend(id: string, c: IntentClass, availability: Availability): Recommendation {
  const unavailable = c.needs.filter((n) => availability[n] === false);
  const conditional = c.needs.filter((n) => availability[n] === undefined);
  return {
    id,
    label: c.label,
    start: unavailable.length > 0 && c.fallback.length > 0 ? c.fallback : c.start,
    toolset: c.toolset,
    notFor: c.notFor,
    verify: c.verify,
    unavailable,
    conditional,
    ifUnavailable: conditional.length > 0 ? c.fallback : [],
  };
}

/**
 * Classifies a task. A cue scores its word count, a pattern 2. The top class wins with more than
 * 1.5 times the next class's score. A close pair that is genuinely complementary (decision
 * history with code, for example) is "mixed" and gets both entry points in order; any other
 * close pair is ambiguous, with no recommendation.
 */
export function classifyIntent(
  task: string,
  classes: Record<string, IntentClass> = DEFAULT_INTENTS,
  availability: Availability = {},
): IntentResult {
  const text = normalize(task);
  const scored = Object.entries(classes)
    .map(([id, c]) => {
      const cues = c.cues.filter((cue) => text.includes(normalize(cue)));
      const patterns = c.patterns.filter((p) => new RegExp(p, "u").test(text.trim()));
      const score =
        cues.reduce((a, cue) => a + normalize(cue).trim().split(" ").length, 0) +
        2 * patterns.length;
      return { id, c, matched: [...cues, ...patterns.map((p) => `/${p.slice(0, 40)}/`)], score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const base = {
    schema: INTENT_SCHEMA as typeof INTENT_SCHEMA,
    components: [] as string[],
    ambiguous: [] as string[],
    fallback: FALLBACK,
  };
  const top = scored[0];
  if (!top) return { ...base, class: null, confidence: "none", matched: [], recommendation: null };
  const second = scored[1];
  const pair = second
    ? MIXES.find(([a, b]) => [a, b].includes(top.id) && [a, b].includes(second.id))
    : undefined;
  // Two asks joined in one request ("why was X changed, and where is it set") are both wanted.
  const joined = / (?:and|also|plus) (?:where|which|what|how|why|when|who)\b/u.test(text);
  if (second && (top.score <= 1.5 * second.score || (pair && joined && second.score >= 2))) {
    if (pair && second.score >= 2) {
      const [first, then] = pair.map((id) =>
        recommend(id, classes[id] as IntentClass, availability),
      );
      const a = first as Recommendation;
      const b = then as Recommendation;
      return {
        ...base,
        class: "mixed",
        components: [...pair],
        confidence: "low",
        matched: [...top.matched, ...second.matched],
        recommendation: {
          id: "mixed",
          label: `${a.label}, then ${b.label.toLowerCase()}`,
          start: [...a.start, ...b.start].slice(0, 6),
          toolset: a.toolset ?? b.toolset,
          notFor: a.notFor,
          verify: `${a.verify}; ${b.verify}`,
          unavailable: [...a.unavailable, ...b.unavailable],
          conditional: [...a.conditional, ...b.conditional],
          ifUnavailable: [...a.ifUnavailable, ...b.ifUnavailable],
        },
      };
    }
    return {
      ...base,
      class: null,
      confidence: "low",
      ambiguous: scored.filter((s) => top.score <= 1.5 * s.score).map((s) => s.id),
      matched: [...top.matched, ...second.matched],
      recommendation: null,
    };
  }
  return {
    ...base,
    class: top.id,
    confidence: top.score >= 2 && (!second || top.score >= 2 * second.score) ? "high" : "low",
    matched: top.matched,
    recommendation: recommend(top.id, top.c, availability),
  };
}

/** Ticket-like ids named in a task (for a bounded local state lookup), at most three. */
export function ticketsIn(task: string): string[] {
  return [...new Set(task.match(/\b[A-Z][A-Z0-9]{1,15}-\d{1,6}(?:\.[a-z0-9-]+)?\b/g) ?? [])].slice(
    0,
    3,
  );
}
