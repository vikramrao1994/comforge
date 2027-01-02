import { z } from "zod";
import { rankByWords } from "./intentWords.js";
import { matchWithin } from "./matchWithin.js";
/**
 * Task intent: which kind of engineering task a request is, and where an agent should start.
 *
 * Deterministic and local: whole-phrase cues and bounded regular-expression patterns per class, and a
 * fixed table of word weights over them (`intentWords.ts`), with explicit mixed, ambiguous and
 * unclassified outcomes. No model or embedding call, and no confidence is a probability: `high` and
 * `low` describe the margin between scores, nothing more. It recommends; it never grants, never selects a tool for the
 * agent, and never turns a read into a write. A repository may add cues and patterns, replace a
 * class's entry points, or add classes through the `intents` section of its routing manifest.
 *
 * Capability-aware: an entry point that needs local initiative state, the GitHub tracker or the
 * knowledge index is replaced by its fallback when that is known to be unavailable, and is
 * marked conditional when it is not known, so an agent is not sent into a call that can only
 * fail. Every recommendation names when the Comforge entry point is the wrong tool.
 */
export const INTENT_SCHEMA = "comforge-intent/v2";
export const NEEDS = ["state", "tracker", "knowledge"];
const Pattern = z
    .string()
    .min(3)
    .max(400)
    .refine((p) => {
    try {
        new RegExp(p, "u");
        return true;
    }
    catch {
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
const HISTORY_PATTERNS = [
    // why + a decision verb: "why did we move", "why was X dropped", "why the team chose"
    String.raw `\bwhy\b(?: \w+){0,8} (?:choose|chose|chosen|pick|picked|move|moved|switch|switched|adopt|adopted|drop|dropped|remove|removed|replace|replaced|introduce|introduced|deprecate|deprecated|disable|disabled|keep|kept|go|went|decide|decided|split|lower|lowered|raise|raised|change|changed|stop|stopped|abandon|abandoned|prefer|preferred|installed|used|built|wrote|pinned)\b`,
    String.raw `\bwhy not\b`,
    String.raw `\bwhy (?:did|do) (?:we|they|you|the team)\b`,
    String.raw `\bwhy (?:did|do) (?:we|they|you|the team) (?:\w+ ){0,3}(?:install|use|build|write|pin|add|set|put|make|need|require|have)\b`,
    String.raw `\b(?:record|note|write up|document) of (?:why|how we|what we)\b`,
    String.raw `\b(?:what|who) (?:made|convinced|persuaded) (?:us|the team|them|you)\b`,
    String.raw `\b(?:who|what|how|when) (?:\w+ ){0,3}(?:decided|chose|settled on)\b`,
    String.raw `\bwhat (?:was|were|is) the (?:thinking|reason|reasoning|motivation|story)\b`,
    String.raw `\b(?:backstory|back story)\b`,
    String.raw `\b(?:report|benchmark|experiment|load test|spike|trial) (?:\w+ ){0,3}(?:conclude|concluded|find|found|show|showed|say|said)\b`,
    String.raw `\b(?:on the table|on what grounds|was there ever|were there ever|instead of what)\b`,
    String.raw `\b(?:have|had|did) (?:we|they|anyone|somebody|someone) (?:\w+ ){0,3}(?:tried|try|considered|consider|attempted|attempt|discussed|discuss|looked at) (?:\w+ ){0,8}(?:before|already|earlier|in the past)?\b`,
    String.raw `\bhow (?:did|has|have) (?:\w+ ){0,8}(?:evolve|evolved|change|changed|come about|end up)\b`,
    String.raw `\b(?:reason|reasons|reasoning|thinking|motivation|rationale|justification|context|story) (?:behind|for)\b`,
    String.raw `\bwhat (?:led|motivated|prompted|drove|caused us|made us)\b`,
    String.raw `\bhow did we (?:end up|get to|arrive|come to)\b`,
    String.raw `\b(?:designs?|options?|approaches|alternatives?|candidates|libraries|tools) (?:\w+ ){0,3}(?:did we|we|were|was) (?:consider|considered|evaluate|evaluated|try|tried|weigh|weighed|compare|compared)\b`,
    String.raw `\b(?:were|was) (?:\w+ ){0,3}(?:evaluated|considered|rejected|tried)\b`,
    String.raw `\bbefore (?:settling|deciding|choosing|picking|we picked|we chose|we settled)\b`,
    String.raw `\b(?:was|were|has|have) (?:\w+ ){0,6}(?:always|ever) (?:\w+ ){0,3}(?:been|this|that|like)\b`,
    String.raw `\bwas (?:\w+ ){1,6}always\b`,
    String.raw `\b(?:changed|evolved|different|moved) (?:\w+ ){0,6}(?:over|since|in the last|in the past|across)\b`,
    String.raw `\band why\b`,
    String.raw `\b(?:over|in) the (?:last|past) (?:year|years|months|quarters?|releases)\b`,
    String.raw `\b(?:earlier|previous|prior|original|old|first|initial) (?:approach|approaches|design|designs|version|attempt|attempts|implementation|plan)\b`,
    String.raw `\bwhat did (?:we|the team|they) learn\b`,
    String.raw `\b(?:incident|postmortem|post mortem|retro|retrospective|audit|rfc|adr|design doc|investigation|spike) (?:\w+ ){0,6}(?:conclude|concluded|found|find|say|said|recommend|recommended|decide|decided|show|showed)\b`,
    String.raw `\b(?:superseded|still current|still valid|still hold|still the decision|reversed|overturned)\b`,
    String.raw `\btrade ?offs? (?:that|which|behind|of)\b`,
];
/** Generic classes. A miss is safe: the agent proceeds with its own tools. */
export const DEFAULT_INTENTS = {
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
            "where are we",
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
            String.raw `\b(?:what|which) (?:\w+ ){0,3}(?:is|are) (?:still )?(?:done|finished|pending|blocked|outstanding|left|open|failing)\b`,
            String.raw `\bwhere (?:did|do) (?:we|they|you) (?:leave|stop|get)\b`,
            String.raw `\b(?:take|took|taking) (?:it |this |the \w+ )?over\b`,
            String.raw `\bstatus of\b`,
            String.raw `\bhow far (?:along|did)\b`,
            String.raw `\b(?:catch|bring|get|fill) (?:me|us) (?:up|in)\b`,
            String.raw `\bup to speed\b`,
            String.raw `\bwhere are we (?:on|with|at)\b`,
            String.raw `\b(?:carry on|continue|keep going|go on|proceed) (?:\w+ ){0,2}(?:with|from|where|on|what)\b`,
            String.raw `\b(?:still|left|remains?|remaining) (?:to do|to be done|to finish|needs? (?:doing|to be done)|on [a-z]+ \d+)\b`,
            String.raw `\b(?:holding (?:up|back)|blocking|stuck on|waiting (?:on|for))\b`,
            String.raw `\b(?:someone else|somebody else|colleague|coworker|teammate|previous|last|other) (?:\w+ ){0,3}(?:started|stopped|left|began|was working|worked on|session|agent)\b`,
            String.raw `\b(?:inherited|half (?:done|finished|way done)|handoff|hand off|handing (?:over|off))\b`,
            String.raw `\b(?:has|have) (?:already )?(?:landed|been done) and what\b`,
            String.raw `\b(?:last|latest) thing (?:done|that happened)\b`,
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
        notFor: "a repository or ticket without local initiative state: comforge status answers not-found there",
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
            String.raw `^(?:please )?review\b`,
            String.raw `\breview (?:the|this|my|our|these|pr|pull|branch|diff|change|changes|commit)\b`,
            String.raw `\b(?:audit|check|look over|go over|assess|evaluate) (?:the |this |my |our )?(?:changes?|diff|branch|commits?|pr|pull request)\b`,
            String.raw `\b(?:pr|pull request) \d+\b`,
            String.raw `\b(?:take a look at|look at|have a look at|go through|read through) (?:the |this |my |our )?(?:pr|pull request|patch|diff|branch|change|changes|commit)\b`,
            String.raw `\b(?:feedback|comments|opinion|thoughts) on (?:the |this |my |our |these )?(?:\w+ )?(?:pr|pull request|patch|diff|branch|changes?|commits?)\b`,
            String.raw `\b(?:safe|ready|ok|okay|good) to merge\b`,
            String.raw `\b(?:did|have) i (?:miss|missed|forget|forgotten|break|broken)\b`,
            String.raw `\b(?:this|the|my|our) (?:\w+ )?(?:patch|branch|diff|change|changes|pr|pull request|commit) (?:\w+ ){0,4}(?:spec|specification|requirements?|ticket|issue|asks?|break|breaks|regress|regressions?)\b`,
            String.raw `\bagainst (?:the |its |our )?(?:\w+ )?(?:spec|specification|requirements?|ticket|acceptance criteria)\b`,
            String.raw `\bsecond (?:pair of eyes|opinion)\b`,
            String.raw `\bcommit range\b`,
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
        verify: "tie every finding to a line of the diff or a failing check, not to the change's own report",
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
            String.raw `\bwhere(?: is| are|s| does| do)? (?:\w+ ){0,6}(?:defined|declared|configured|set|stored|located|implemented|live|lives|registered|wired)\b`,
            String.raw `\b(?:which|what) (?:file|module|class|function|package|component|directory|folder) (?:\w+ ){0,4}(?:defines|implements|exports|holds|contains|handles|owns|sets)\b`,
            String.raw `\b(?:find|list|show|locate) (?:me )?(?:every|all|the)? ?(?:call sites?|callers|usages?|references|uses|definition|file|files)\b`,
            String.raw `\bwhat(?:s| is)? the signature\b`,
            String.raw `\b(?:on |in )?(?:which|what) (?:line|lines)\b`,
            String.raw `\b(?:locate|point me (?:to|at)|take me to|jump to)\b`,
            String.raw `\bwhat (?:\w+ )?(?:handles|parses|reads|writes|renders|sends|emits|triggers|creates|validates|loads) (?:the|this|our|that|a)\b`,
            String.raw `\bshow me (?:the |where |every |all )?(?:\w+ ){0,2}(?:code|definition|implementation|source|function|class|file|declared|defined|callers)\b`,
            String.raw `\b(?:class|function|file|module|component|package|code) (?:is |that is |that s )?(?:responsible for|in charge of|takes care of)\b`,
            String.raw `\bwhere (?:do|does|did) (?:we|it|the \w+|this) (?:\w+ )?(?:read|write|set|load|parse|call|create|handle|store|check|validate|send|register|define|open)\b`,
            String.raw `\bwhat (?:parameters|arguments|args|fields|props|type) (?:\w+ ){1,4}(?:take|takes|accept|accepts|return|returns|have|has|expect|expects)\b`,
            String.raw `\bwhat does \w+ return\b`,
            String.raw `\bwhat line\b`,
            String.raw `\b(?:who|what) (?:calls|imports|uses)\b`,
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
            String.raw `\bwrite (?:a |an |some |the )?(?:\w+ )?(?:unit |integration |e2e |end to end )?tests?\b`,
            String.raw `^(?:fix|add|implement|refactor|rename|port|migrate|remove|delete|update|upgrade|convert|replace|extract|introduce)\b`,
            String.raw `\b(?:unused|dead|duplicate|duplicated|legacy|messy) (?:\w+ )?(?:code|exports?|imports?|functions?|files?|variables?|types?|styles?)\b`,
            String.raw `^(?:create|make|build|change|move|split|merge the two|optimi[sz]e|speed up|support|handle|swap|bump|drop|turn|rewrite|wire|expose|validate the|cache|log|parse|allow|prevent|stop|clean up|simplify|reduce|cover|paginate|throttle|debounce|teach) (?:\w+)\b`,
            String.raw `\b(?:sort it out|make it work|is broken|off by one|throws? an? (?:error|exception)|crash(?:es|ing)? (?:when|on|if)|from (?:leaking|crashing|hanging|failing))\b`,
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
            String.raw `\b(?:pr|pull request) (?:\w+ ){0,3}merged\b`,
            String.raw `\b(?:ship|land|publish|submit|finali[sz]e|wrap up|close out|deliver) (?:\w+ ){0,3}(?:ticket|initiative|work|branch|it|this|[a-z]+ \d+)\b`,
            String.raw `\b(?:open|create|raise|file|put up|send) (?:a |an |the |up )?(?:\w+ )?(?:pr|pull request)\b`,
            String.raw `\bput (?:it|this|that) up for review\b`,
            String.raw `\b(?:pr|pull request|delivery|publication|publish|deliver|it) (?:\w+ ){0,3}(?:died|failed|crashed|interrupted|timed out|half way|halfway|stopped)\b`,
            String.raw `\b(?:interrupted|partial|unfinished|half finished|uncertain) (?:\w+ )?(?:delivery|publication|publish|write)\b`,
            String.raw `\b(?:did it|did that|did the \w+|whether it) go through\b`,
            String.raw `\b(?:pr|pull request|branch|it) (?:\w+ ){0,2}(?:merged|went in|landed|is in)(?: \w+){0,6} (?:tidy|remove|delete|clean|worktree|checkout|cleanup)\b`,
            String.raw `\b(?:post|publish|record|write|file) (?:\w+ ){0,3}completion\b`,
            String.raw `\b(?:tidy up|remove|delete|clean up|get rid of) (?:\w+ ){0,3}(?:worktree|checkout)\b`,
            String.raw `\bmerged\b(?: \w+){0,4} (?:cleanup|clean up)\b`,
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
    onboarding: IntentClassSchema.parse({
        label: "Setting up Comforge",
        cues: [
            "onboarding",
            "onboard",
            "comforge config",
            "comforge configuration",
            "agent skills",
            "installed skills",
            "comforge skills",
            "comforge doctor",
            "comforge init",
        ],
        patterns: [
            String.raw `\b(?:set up|setting up|setup|install|installing|adopt|adopting|add|adding|configure|configuring|bootstrap|enable|wire up|hook up|connect|get started with|start using|introduce|roll out|try out|initiali[sz]e) (?:\w+ ){0,5}comforge\b`,
            String.raw `\bcomforge (?:\w+ ){0,4}(?:set up|setup|installed|install|installation|configured|onboarded|running here|going)\b`,
            String.raw `\b(?:set up|install|update|upgrade|refresh|reinstall|add|configure|enable|register|wire up|connect) (?:\w+ ){0,4}(?:skills?|mcp|hooks?)\b`,
            String.raw `\b(?:skills?|mcp server|mcp entry|hooks?) (?:\w+ ){0,4}(?:out of date|outdated|stale|missing|not installed|installed|set up|configured)\b`,
            String.raw `\b(?:missing|left|needed|incomplete) (?:\w+ ){0,4}(?:setup|set up|onboarding)\b`,
            String.raw `\b(?:get|getting|try|trying|use|using|start|run|bring) (?:\w+ ){0,2}comforge (?:\w+ ){0,3}(?:going|running|working|on|in|into|with|for)\b`,
            String.raw `\bcomforge (?:\w+ ){0,3}(?:skills?|mcp|hooks?|setup|config|configuration|integration)\b`,
            String.raw `\b(?:before|so that) comforge can\b`,
            String.raw `\b(?:start|begin|prepare|ready) (?:\w+ ){0,3}(?:governed delivery|the repo|this repo|our repo)\b`,
            String.raw `\b(?:trusted baseline|awaiting (?:the )?(?:trusted|owner)|doctor says|local plan)\b`,
            String.raw `\b(?:which|what) (?:onboarding |setup )?profile\b`,
        ],
        start: [
            "comforge onboarding inspect, then onboarding plan --profile assurance|connected|factory: previews, nothing is written",
            "comforge onboarding apply --plan FILE --execute, only after the developer agreed to that plan",
        ],
        needs: [],
        fallback: [],
        toolset: null,
        notFor: "work in a repository that is already set up",
        verify: "comforge doctor: a local setup stays a draft until the owner merges it to the base branch",
    }),
    assurance: IntentClassSchema.parse({
        label: "Checking the repository",
        cues: [
            "architecture check",
            "architecture rules",
            "architecture policy",
            "security policy",
            "security check",
            "hygiene",
            "repository health",
            "repo health",
            "health check",
            "health audit",
            "domain boundaries",
            "import cycles",
            "dependency cycles",
            "circular imports",
            "circular dependencies",
            "policy violations",
            "compliance",
        ],
        patterns: [
            String.raw `\b(?:audit|scan|health check) (?:\w+ ){0,3}(?:repo|repository|codebase|project|monorepo)\b`,
            String.raw `\b(?:run|do|start|need|want|give me|get) (?:\w+ ){0,3}(?:audit|health check|scan)\b`,
            String.raw `\b(?:violat\w+|breaks?|breaking|breach\w*|respects?|obeys?|compl(?:y|ies)|conforms?) (?:\w+ ){0,6}(?:rules?|polic(?:y|ies)|boundar(?:y|ies)|layers?|layering|architecture)\b`,
            String.raw `\b(?:rules?|polic(?:y|ies)|boundar(?:y|ies)|layers?|layering) (?:\w+ ){0,6}(?:violat\w+|broken|breached|hold|holds|held|respected|enforced)\b`,
            String.raw `\b(?:which|what) (?:\w+ ){0,2}(?:checks?|validations?|gates?) (?:\w+ ){0,4}(?:pass|run|required|green|must|have to|need)\b`,
            String.raw `\bhow (?:healthy|clean|secure|sound) (?:is|are)\b`,
            String.raw `\b(?:any|find|look for|check for) (?:\w+ ){0,3}(?:cycles?|circular|leaked secrets?|committed secrets?|secrets? committed)\b`,
            String.raw `\b(?:repo|repository|codebase|code base|project) (?:\w+ ){0,3}(?:in good shape|healthy|clean|in order|sound|compliant)\b`,
            String.raw `\bviolations?\b`,
            String.raw `\b(?:rules?|polic(?:y|ies)) (?:\w+ ){0,3}(?:followed|met|satisfied|obeyed|kept|adhered)\b`,
            String.raw `\b(?:credentials?|secrets?|tokens?|keys?|passwords?) (?:\w+ ){0,5}(?:committed|leaked|checked in|in (?:the )?(?:repo|repository|history|git))\b`,
            String.raw `\b(?:leaked|committed|hard ?coded|checked in) (?:credentials?|secrets?|tokens?|api keys?|passwords?)\b`,
            String.raw `\b(?:import|imports|importing|depend|depends|depending|reach|reaches|reaching) (?:\w+ ){0,3}(?:each other|in a circle|into|from (?:the )?(?:infrastructure|infra|domain|ui|core|lower|upper|other))\b`,
            String.raw `\b(?:run|execute) (?:\w+ ){0,3}(?:policy|architecture|security|hygiene|governance) checks?\b`,
            String.raw `\b(?:state|health|condition) of (?:the |this |our )?(?:repo|repository|codebase|code base)\b`,
        ],
        start: [
            "comforge audit plan --mode quick, then audit run --plan-id ID and audit report --run-id ID: reads files, runs no test",
            "comforge architecture validate, hygiene validate or security check --base REF for one policy",
        ],
        needs: [],
        fallback: [],
        toolset: null,
        notFor: "the logic of one change: read its diff and tests",
        verify: "say what was not checked: incomplete, blocked and not-applicable are not a pass",
    }),
};
/** Pairs that are genuinely complementary: both parts are recommended, in this order. */
const MIXES = [
    ["history", "navigation"],
    ["history", "review"],
    ["history", "implementation"],
    ["handover", "review"],
];
export const IntentsSchema = z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/), IntentClassSchema.partial().extend({
    cues: z.array(z.string().min(2).max(80)).max(120).optional(),
    patterns: z.array(Pattern).max(40).optional(),
}));
const normalize = (s) => ` ${s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
/** A polite or conversational opening, taken off before the patterns: "can you please fix" is "fix". */
const OPENING = /^(?:(?:please|pls|hey|hi|ok|okay|now|so|can you|could you|would you|will you|i need you to|i need to|i want to|i want you to|i d like to|i d like you to|we need to|we should|we have to|we want to|need to|let s|lets|go ahead and|help me|help us|time to) )+/;
/** The classes in force: the defaults, with a repository's additions and replacements merged. */
export function intentClasses(overrides = undefined) {
    const parsed = overrides === undefined ? {} : IntentsSchema.parse(overrides);
    const out = { ...DEFAULT_INTENTS };
    for (const [id, o] of Object.entries(parsed)) {
        const base = out[id];
        const merged = base
            ? {
                ...base,
                ...o,
                cues: [...base.cues, ...(o.cues ?? [])],
                patterns: [...base.patterns, ...(o.patterns ?? [])],
            }
            : o;
        out[id] = IntentClassSchema.parse(merged);
    }
    return out;
}
const FALLBACK = "Use the agent's own search, read and git tools; Comforge is optional for this task.";
function recommend(id, c, availability) {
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
const cuesIn = (text, c) => c.cues.filter((cue) => text.includes(normalize(cue)));
const SHIPPED = new Set(Object.values(DEFAULT_INTENTS).flatMap((c) => c.patterns));
const compiled = new Map();
const patternsIn = (asked, c) => {
    const supplied = c.patterns.filter((p) => !SHIPPED.has(p));
    const matched = supplied.length > 0 ? matchWithin(supplied, asked).matched : null;
    return c.patterns.filter((p) => {
        // A pattern that came with a repository runs under a limit; the shipped ones are tested here.
        if (matched && !SHIPPED.has(p))
            return matched.has(p);
        let r = compiled.get(p);
        if (!r) {
            r = new RegExp(p, "u");
            compiled.set(p, r);
        }
        return r.test(asked);
    });
};
/** The supplied patterns that were stopped for this task, and so say nothing about it. */
export function unansweredPatterns(task, classes) {
    const asked = normalize(task).trim().replace(OPENING, "");
    return Object.values(classes).flatMap((c) => {
        const supplied = c.patterns.filter((p) => !SHIPPED.has(p));
        return supplied.length > 0 ? matchWithin(supplied, asked).stopped : [];
    });
}
/** How many of the shipped cues and patterns match, for each class: evidence the word table weighs. */
export function ruleHits(task) {
    const text = normalize(task);
    const asked = text.trim().replace(OPENING, "");
    return Object.fromEntries(Object.entries(DEFAULT_INTENTS).map(([id, c]) => [
        id,
        cuesIn(text, c).length + patternsIn(asked, c).length,
    ]));
}
/** The lead the likeliest class needs over the next: below it the answer is "not sure", never a guess. */
export const WORD_MARGIN = 0.2;
/**
 * Classifies a task. What the repository's own cues say comes first: they were written for it. Then two
 * asks in one request that belong together are "mixed", with both entry points in order. Everything else
 * is weighed by its words; where two classes are close there is no recommendation.
 */
export function classifyIntent(task, classes = DEFAULT_INTENTS, availability = {}) {
    const rules = classifyByRules(task, classes, availability);
    if (ownEvidence(task, classes) || (rules.class === "mixed" && JOINED.test(normalize(task))))
        return rules;
    const hits = ruleHits(task);
    const { ranked, words } = rankByWords(task, hits);
    let [top, second] = ranked;
    // "Nothing of ours" by a hair, and the phrases know one class alone, the very next: "set up comforge".
    if (top?.id === "none" &&
        second &&
        top.share - second.share < WORD_MARGIN &&
        Object.entries(hits).every(([id, n]) => n > 0 === (id === second?.id)))
        [top, second] = [{ ...second, share: top.share + WORD_MARGIN }, top];
    const base = {
        schema: INTENT_SCHEMA,
        components: [],
        ambiguous: [],
        fallback: FALLBACK,
    };
    if (!top || !second)
        return rules;
    const lead = top.share - second.share;
    const chosen = classes[top.id];
    if (lead < WORD_MARGIN || top.id === "none" || !chosen)
        return {
            ...base,
            class: null,
            confidence: lead < WORD_MARGIN ? "low" : "none",
            ambiguous: lead < WORD_MARGIN ? [top.id, second.id].filter((id) => classes[id] !== undefined) : [],
            matched: lead < WORD_MARGIN ? words : [],
            recommendation: null,
        };
    return {
        ...base,
        class: top.id,
        confidence: lead >= 0.5 ? "high" : "low",
        matched: words,
        recommendation: recommend(top.id, chosen, availability),
    };
}
/** Whether a cue, a pattern or a class that the repository added matches. */
function ownEvidence(task, classes) {
    if (classes === DEFAULT_INTENTS)
        return false;
    const text = normalize(task);
    const asked = text.trim().replace(OPENING, "");
    return Object.entries(classes).some(([id, c]) => {
        const ours = DEFAULT_INTENTS[id];
        const added = {
            ...c,
            cues: c.cues.filter((x) => !ours?.cues.includes(x)),
            patterns: c.patterns.filter((x) => !ours?.patterns.includes(x)),
        };
        return cuesIn(text, added).length + patternsIn(asked, added).length > 0;
    });
}
/** Two asks joined in one request ("why was X changed, and where is it set") are both wanted. */
const JOINED = / (?:and|also|plus) (?:where|which|what|how|why|when|who)\b/u;
/**
 * By phrases alone. A cue scores its word count, a pattern 2. The top class wins with more than 1.5
 * times the next class's score. A close pair that is genuinely complementary (decision history with code,
 * for example) is "mixed" and gets both entry points in order; any other close pair is ambiguous.
 */
function classifyByRules(task, classes, availability) {
    const text = normalize(task);
    const asked = text.trim().replace(OPENING, "");
    const scored = Object.entries(classes)
        .map(([id, c]) => {
        const cues = cuesIn(text, c);
        const patterns = patternsIn(asked, c);
        const score = cues.reduce((a, cue) => a + normalize(cue).trim().split(" ").length, 0) +
            2 * patterns.length;
        return { id, c, matched: [...cues, ...patterns.map((p) => `/${p.slice(0, 40)}/`)], score };
    })
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const base = {
        schema: INTENT_SCHEMA,
        components: [],
        ambiguous: [],
        fallback: FALLBACK,
    };
    const top = scored[0];
    if (!top)
        return { ...base, class: null, confidence: "none", matched: [], recommendation: null };
    const second = scored[1];
    const pair = second
        ? MIXES.find(([a, b]) => [a, b].includes(top.id) && [a, b].includes(second.id))
        : undefined;
    const joined = JOINED.test(text);
    if (second && (top.score <= 1.5 * second.score || (pair && joined && second.score >= 2))) {
        if (pair && second.score >= 2) {
            const [first, then] = pair.map((id) => recommend(id, classes[id], availability));
            const a = first;
            const b = then;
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
export function ticketsIn(task) {
    return [
        ...new Set(task.match(/\b[A-Z][A-Z0-9]{1,15}(?:-[A-Z0-9]{1,24}){0,6}-\d{1,6}(?:\.[a-z0-9-]+)?\b/g) ?? []),
    ].slice(0, 3);
}
