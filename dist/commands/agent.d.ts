import { type Availability } from "../intent.ts";
import { type Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * This package's version. A literal on purpose: reading package.json when the module loads fails
 * where there is no such file (a bundled Worker), and a bundler cannot resolve it. The release
 * tooling sets it in each version PR (tooling/release/packages.ts `versionConstant`), and
 * test/version.test.ts fails when it differs from package.json.
 */
export declare const PACKAGE_VERSION = "0.32.0";
/** What each command does, for `--help`, `capabilities` and documentation. One table, one truth. */
export declare const COMMANDS: readonly [{
    readonly name: "init";
    readonly usage: "init [--governed] [--base-branch NAME] [--language LIST] [--policies recommended|LIST] [--tdd off|observe|enforce] [--offline] [--write] [--force]";
    readonly summary: "Detect the base branch (asking the remote), languages, CI and validation commands, and preview (or write) comforge.config.json; a rerun adds only missing settings and keeps every value the owner set. --policies proposes editable architecture, hygiene and security policies, written only where none exists. --governed adds the specification, completion and context sections and lists the capability and authorization choices left to the owner (never granted). Never runs a script it finds.";
    readonly writes: "repository file, only with --write";
    readonly dryRunByDefault: true;
}, {
    readonly name: "agent";
    readonly usage: "agent install --client claude-code|codex|opencode [--mcp] [--toolset NAME] [--offline] [--hooks [--mode off|observe|enforce] [--tdd-mode off|observe|enforce] [--fail-closed] [--scope project|local] [--github-servers A,B] [--other-servers C,D]] [--write] [--force] | agent hooks <status|check|uninstall> [--client claude-code|codex|opencode] [--scope project|local] [--write] [--force] | agent skills <status|update|uninstall> --client claude-code|codex|opencode [--keep A,B] [--merge A,B] [--replace A,B] [--write] | agent hooks evaluate [--client claude-code|codex|opencode] --mode MODE [--tdd-mode MODE] [--fail-closed] [--github-servers A,B] [--other-servers C,D] [--event FILE]";
    readonly summary: "Plan (or write) the agent integration: task-shaped skills, with --mcp a comforge entry in .mcp.json, and with --hooks an opt-in tool-call hook (Claude Code and Codex PreToolUse, an OpenCode plugin) that denies direct git push, GitHub writes and package publication before they run (observe by default; enforce explicitly). hooks status/check/uninstall inspect, test and remove only Comforge's own entry; evaluate shows the decision for one event. skills compares the installed skills with this version: unedited ones can be updated or removed, an edited one is kept until --keep, --merge or --replace names it.";
    readonly writes: "repository files, only with --write";
    readonly dryRunByDefault: true;
}, {
    readonly name: "doctor";
    readonly usage: "doctor [--offline]";
    readonly summary: "Read-only environment, configuration and credential checks; lifecycle.ready and its blockers say whether start, publish and deliver can run here. onboarding names the setup state (uninitialized, local-plan, awaiting-trusted-baseline, awaiting-owner-authorization, ready-read-only, ready-governed), the base branch and its evidence, the trusted baseline, scoped authorization guidance and every adoption capability with a status, reason code, prerequisites and the next step. --offline does not ask the remote.";
    readonly writes: "none";
    readonly dryRunByDefault: false;
}, {
    readonly name: "capabilities";
    readonly usage: "capabilities";
    readonly summary: "This table, exit codes, error codes and what the CLI never does.";
    readonly writes: "none";
    readonly dryRunByDefault: false;
}, {
    readonly name: "context";
    readonly usage: "context [--task TEXT] | context --initiative TICKET[.phase] [--expand LIST] [--known DIGEST] | context check";
    readonly summary: "The one routing category a task matches; or one initiative's resume brief: state, blockers and the next step in one read.";
    readonly writes: "none";
    readonly dryRunByDefault: false;
}, {
    readonly name: "onboarding";
    readonly usage: "onboarding inspect | onboarding plan --profile assurance|connected|factory|minimal|custom [--capabilities A,B] [--agents A,B] [--language LIST] [--base-branch NAME] [--ask-remote] [--offline] | onboarding plan --from RECEIPT|- | onboarding apply (--plan FILE|- | --expect-digest HEX with the plan's choices) [--execute]";
    readonly summary: "One reviewed setup plan over init, agent install and doctor. inspect says what is here, what is in force and which profile fits. plan lists every file as add, keep, suggest or conflict, with a digest over the repository, its inputs and the choices; no network unless --ask-remote. Beside it, guide says what this session can write, the status, the one next command and a receipt that plan --from takes in another session. apply computes the plan again and writes only when nothing changed, all files or none. It keeps existing values and edited files, and never installs, commits, grants or starts anything.";
    readonly writes: "repository files, only apply with --execute";
    readonly dryRunByDefault: true;
}, {
    readonly name: "orient";
    readonly usage: "orient --task TEXT";
    readonly summary: "What an agent needs before it starts, in one bounded read (about 2,000 estimated tokens at most): the kind of task, pointers to committed decisions and files with their freshness, what may be written here, the ticket's state, the skills to open, what is missing, a handoff block and the next step. Local; starts nothing.";
    readonly writes: "none (the derived knowledge index may refresh)";
    readonly dryRunByDefault: false;
}, {
    readonly name: "schema";
    readonly usage: "schema <config|capabilities>";
    readonly summary: "A versioned JSON Schema.";
    readonly writes: "none";
    readonly dryRunByDefault: false;
}, {
    readonly name: "start";
    readonly usage: "start <TICKET[.phase]> [--issue N] [--expect-digest HEX] [--no-provision] [--tdd observe|enforce]";
    readonly summary: "Verify the specification and create an isolated checkout from the fetched base.";
    readonly writes: "local checkout and state";
    readonly dryRunByDefault: false;
}, {
    readonly name: "adopt";
    readonly usage: "adopt <TICKET> --issue N --pr P --expect-head SHA [--expect-digest HEX] [--no-provision] [--execute]";
    readonly summary: "Brings an existing same-repository pull request under the lifecycle in place, bound to its exact head, base and the verified specification. Earlier commits stay labelled ungoverned; delivery updates that pull request, cleanup never deletes its branch. No GitHub write.";
    readonly writes: "local checkout and state, only with --execute";
    readonly dryRunByDefault: true;
}, {
    readonly name: "revise";
    readonly usage: "revise <PR> [--reviewed-head SHA] [--no-provision]";
    readonly summary: "Resume an initiative for a revision of its open pull request.";
    readonly writes: "local state";
    readonly dryRunByDefault: false;
}, {
    readonly name: "status";
    readonly usage: "status [TICKET[.phase]]";
    readonly summary: "Local state of one or every initiative.";
    readonly writes: "none";
    readonly dryRunByDefault: false;
}, {
    readonly name: "tdd";
    readonly usage: "tdd <status|begin|red|green|refactor|reset|exception> <TICKET[.phase]> [--criterion ID] [--expect TEST[,TEST]] [--allow-missing] [--accept-dirty] [--no-op] [--reason TEXT] [--grant FILE]";
    readonly summary: "Run the initiative's test-driven cycle: RED and GREEN execute the pinned test runner and record verified evidence.";
    readonly writes: "local state";
    readonly dryRunByDefault: false;
}, {
    readonly name: "verify";
    readonly usage: "verify <TICKET[.phase]> [--commit SHA] [--with NAME[,NAME]] [--keep] [--reason TEXT [--grant FILE]]";
    readonly summary: "Run the trusted validation commands on the exact committed head; record PASS/FAIL. When the only blocking security findings are policy-change findings (a policy relaxed, mixed or unknown against the trusted base), --reason records the rationale and the owner accepts them for this exact head: an owner-grant validation grant with accept-validation-changes (--grant), or the operator in operator mode.";
    readonly writes: "local state";
    readonly dryRunByDefault: false;
}, {
    readonly name: "publish";
    readonly usage: "publish <TICKET[.phase]> --title TEXT [--draft] [--grant FILE] [--execute]";
    readonly summary: "Push the validated head and create or update its pull request.";
    readonly writes: "git push, GitHub pull request";
    readonly dryRunByDefault: true;
}, {
    readonly name: "complete";
    readonly usage: "complete --result FILE [--grant FILE] [--execute] | complete --template TYPE --outcome OUTCOME | complete --status ISSUE";
    readonly summary: "Validate a completion result and publish it as one issue comment, linked from the PR; or print a result skeleton; or read an issue's records and the current one.";
    readonly writes: "GitHub issue comment, PR body";
    readonly dryRunByDefault: true;
}, {
    readonly name: "deliver";
    readonly usage: "deliver <TICKET[.phase]> --title TEXT --result FILE [--no-pr] [--draft] [--grant FILE] [--execute]";
    readonly summary: "publish, then complete; an interrupted delivery exits 4 and is rerun.";
    readonly writes: "as publish and complete";
    readonly dryRunByDefault: true;
}, {
    readonly name: "grant";
    readonly usage: "grant template <ID> [--hours N] | grant sign <ID> --grant FILE --key FILE";
    readonly summary: "Owner grants: an unsigned grant for the current head, or sign one (on the owner's machine).";
    readonly writes: "none";
    readonly dryRunByDefault: false;
}, {
    readonly name: "knowledge";
    readonly usage: "knowledge <index|search|get|status|bundle> [QUERY] [--rebuild] [--allow-stale] [--query Q] [--ticket T] [--doc-type A,B] [--domain A,B] [--path-prefix P] [--archive] [--limit N] [--sections-per-document N] [--path P] [--section H] [--outline] [--full] [--max-bytes N] [--revision SHA] [--out FILE]";
    readonly summary: "Search the repository's committed documents (optional @comforge/knowledge). Results are untrusted evidence.";
    readonly writes: "the derived index file; a bundle file for bundle";
    readonly dryRunByDefault: false;
}, {
    readonly name: "dispatch";
    readonly usage: "dispatch <doctor|policy|readiness|prepare|capabilities|options|estimate|handoff|takeover|return|reconcile|scan|authorize|answer|run|watch|status|inspect|events|pause|resume|cancel|recover|retry|enqueue> [JOB] [--config FILE] [--record] [--repository KEY (doctor, policy, readiness, capabilities) or OWNER/NAME (authorize, enqueue)] [--issue N] [--pr N] [--expect-digest HEX] [--expect-head SHA] [--grant FILE] [--client ID] [--delivery none|draft|ready] [--hours N] [--launches N] [--model NAME] [--effort LEVEL] [--max-output-tokens N] [--max-thinking-tokens N] [--once] [--execute] [--max-cycles N] [--since CURSOR] [--limit N] [--terminate] [--confirm] [--offline] [--request FILE]";
    readonly summary: "The optional local dispatcher (@comforge/dispatch): queue owner-authorized issues and revisions, run a locally signed-in agent in the governed checkout, verify and deliver through this lifecycle. Off until its local configuration enables it; never merges.";
    readonly writes: "the local dispatch ledger; run, watch and retry (with --execute) start agents and deliver through deliver's own authorization";
    readonly dryRunByDefault: true;
}, {
    readonly name: "hygiene";
    readonly usage: "hygiene <check|validate|plan> [--policy PATH] [--graph FILE]";
    readonly summary: "Repository hygiene policy (optional @comforge/validation): protected artifacts, archive boundaries, references, duplicates, size, metadata, version pins. check = staged, validate = whole tree, plan = read-only inventory. Never changes a file.";
    readonly writes: "none";
    readonly dryRunByDefault: false;
}, {
    readonly name: "architecture";
    readonly usage: "architecture <check|validate|plan|graph> [--policy PATH] [--graph FILE]";
    readonly summary: "Architecture policy over a language-independent dependency graph (optional @comforge/validation; TypeScript, Rust and Go analyzers): domain boundaries, cycles, ownership, Go package members (symbol-usage) and Rust paths written outside `use`, from static facts only. Incomplete facts, including a required analyzer the policy does not configure, exit 4, never a pass.";
    readonly writes: "none";
    readonly dryRunByDefault: false;
}, {
    readonly name: "verification";
    readonly usage: "verification <doctor|list|check|compare|build> [--scope graph|policy|dispatcher|all|consumer] [--model ID,ID] [--seed N] [--cases N] [--archive FILE --out FILE]";
    readonly summary: "Experimental and off by default (optional @comforge/verification and an engine the owner builds and pins): an independent oracle for domain rules and cycles, and bounded models of policy changes and the dispatcher. check needs --scope; compare asks both engines the same graphs. A repository can bring models of its own (comforge.models.json): list shows them, --scope consumer or --model asks about them with the engine that the owner registered for their sources, build makes that engine and registers nothing. proved is said of a model within stated bounds. Advisory: it approves nothing, and whatever is not a proof exits 4, a counterexample 1.";
    readonly writes: "none; build writes the file named by --out";
    readonly dryRunByDefault: false;
}, {
    readonly name: "security";
    readonly usage: "security <check|validate|explain|doctor|baseline> [--base REF [--head REF]] [--policy PATH] [--sarif FILE,…] [--require-trusted-policy] [--reason TEXT]";
    readonly summary: "Security policy for agent-made changes (optional @comforge/validation): agent permissions, MCP endpoints, workflow permissions and checks, secrets, protected paths, optional scanners. check judges a change by the trusted base's policy; incomplete facts exit 4, never a pass. Never changes a file.";
    readonly writes: "none";
    readonly dryRunByDefault: false;
}, {
    readonly name: "audit";
    readonly usage: "audit plan [--scopes A,B] [--ref REF] [--mode quick|deep] [--model NAME] [--effort LEVEL] | audit run --plan-id ID [--execute] | audit <status|report|cancel> --run-id ID | audit list [--limit N] | audit compare --from ID --to ID | audit events --run-id ID [--since N] [--format journal|cloudevents] | audit draft --run-id ID --findings A,B | audit handoff --run-id ID [--client claude-code|codex|generic]";
    readonly summary: "Repository health of one exact commit: documentation, architecture, validation, security, agent readiness, maintainability and performance, as findings with evidence and coverage. Never a score, and incomplete facts are never a pass. deep adds an agent that can only read a snapshot (needs --execute). draft writes a specification text from selected findings; it publishes nothing.";
    readonly writes: "the audit's own state under the user's state directory; never the repository or GitHub";
    readonly dryRunByDefault: false;
}, {
    readonly name: "consumer";
    readonly usage: "consumer verify | consumer readback <PACKAGE> <VERSION> [--write] | consumer update <PACKAGE@VERSION>... [--rollback] [--execute]";
    readonly summary: "For a repository that installs Comforge from npm: verify the installed packages against its lock record, read a published version back against its public Git release and provenance, or update pins atomically.";
    readonly writes: "none for verify; the lock record with readback --write; package.json, the lockfile and the record with update --execute (restored on failure; never commits)";
    readonly dryRunByDefault: true;
}, {
    readonly name: "report";
    readonly usage: "report <observe|generate|manifest|verify> [ID] [--type TYPE] [--title T] [--report PATH] [--dir PATH] [--manifest PATH] [--commit SHA]";
    readonly summary: "Observed facts of a candidate, a report skeleton from them, its evidence manifest and their verification. Never an approval.";
    readonly writes: "files in the initiative's checkout (observe, generate, manifest); none for verify";
    readonly dryRunByDefault: false;
}, {
    readonly name: "recover";
    readonly usage: "recover <TICKET[.phase]> [--abandon] [--grant FILE] [--execute]";
    readonly summary: "Reconcile this initiative's unresolved GitHub writes; --abandon gives up one a complete search did not find.";
    readonly writes: "write ledger";
    readonly dryRunByDefault: true;
}, {
    readonly name: "cleanup";
    readonly usage: "cleanup <PR|TICKET[.phase]> [--allow-missing-completion] [--grant FILE] [--execute]";
    readonly summary: "After a merge: remove the checkout and close the local record.";
    readonly writes: "local checkout and state";
    readonly dryRunByDefault: true;
}, {
    readonly name: "migrate";
    readonly usage: "migrate [--rollback] [--wait SECONDS] [--execute]";
    readonly summary: "Imports an earlier lifecycle's local state (state.legacy); --rollback undoes an import nothing has changed since.";
    readonly writes: "local state (and a sentinel in the legacy directory)";
    readonly dryRunByDefault: true;
}, {
    readonly name: "spec";
    readonly usage: "spec publish <TICKET> --title T --body-file FILE [--issue N] [--key K] [--grant FILE] [--execute] | spec adopt <TICKET> --issue N [--expect-content-digest D] [--grant FILE] [--execute]";
    readonly summary: "Publishes a specification issue (digest marker, idempotent, read back); --issue replaces one. adopt makes an existing hand-written issue the specification in place: its title and text unchanged, a provenance comment first, issues:update (not issues:create), and --execute only with the content digest the dry run printed. Owner-grant needs a publish-specification command grant (the dry run prints its template).";
    readonly writes: "one GitHub issue (adopt: its body, and one provenance comment)";
    readonly dryRunByDefault: true;
}, {
    readonly name: "review";
    readonly usage: "review publish --review-file FILE [--grant FILE] [--execute] | review list <PR> | review get <PR> latest|<COMMENT>";
    readonly summary: "Publishes an advisory review comment bound to the reviewed head (never a native review or approval; not of one's own PR), lists a PR's advisory reviews with integrity and provenance, or gets the newest one a caller may act on (verified, trusted author, current head) as evidence.";
    readonly writes: "one pull-request comment (publish)";
    readonly dryRunByDefault: true;
}, {
    readonly name: "comments";
    readonly usage: "comments <ISSUE|PR>";
    readonly summary: "Every comment of an issue or pull request, as bounded untrusted text.";
    readonly writes: "nothing";
    readonly dryRunByDefault: false;
}, {
    readonly name: "prs";
    readonly usage: "prs [--state open|closed|all]";
    readonly summary: "The repository's pull requests (title as untrusted text, head, base, merged).";
    readonly writes: "nothing";
    readonly dryRunByDefault: false;
}, {
    readonly name: "artifact";
    readonly usage: "artifact <COMMIT> <PATH>";
    readonly summary: "A file at an exact commit, under the trusted artifacts.readable paths (text, binary or too-large; never raw bytes).";
    readonly writes: "nothing";
    readonly dryRunByDefault: false;
}, {
    readonly name: "artifacts";
    readonly usage: "artifacts <attach|list|pull|get|verify|revoke|prune|inspect> (--issue N | --pr N) [FILE|DIR|ID...]";
    readonly summary: "Exchange files on issues and pull requests: native GitHub storage first, verified manifests, byte-exact pulls (needs @comforge/artifacts).";
    readonly writes: "attach: storage and one comment; revoke/prune: deletes stored bytes and comments (with --execute and artifacts:write)";
    readonly dryRunByDefault: true;
}];
export declare function capabilities(): CommandResult;
/**
 * What a task's recommendation can rely on in this session, from cheap local checks only: a
 * direct state lookup for the tickets the task names, whether the configured credential variable
 * is set, and whether the optional knowledge package resolves. Unknown stays unknown. `known`
 * (from an embedding server that knows its own listing) overrides each field.
 */
export declare function sessionAvailability(rt: Runtime, root: string, commonDir: string, task: string, known?: Availability): Promise<Availability>;
/**
 * Synchronous, as it has been since 0.1.0 (embedders call it directly). The availability a
 * task's recommendation uses is passed in; `sessionAvailability` computes it beforehand.
 */
export declare function context(rt: Runtime, options: {
    task?: string;
    check?: boolean;
    availability?: Availability;
}): CommandResult;
export declare const resolvesNextToCli: (specifier: string) => boolean;
export declare function doctor(given: Runtime, options?: {
    /** Do not ask the remote for its default branch. */
    offline?: boolean;
    /** Tests: whether an optional package resolves next to the CLI. */
    resolvable?: (specifier: string) => boolean;
}): Promise<CommandResult>;
