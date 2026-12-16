export declare const POLICY_VERSION = "comforge-tool-policy/v1";
export declare const MODES: readonly ["off", "observe", "enforce"];
export type Mode = (typeof MODES)[number];
export type ToolCall = {
    kind: "shell";
    command: string;
} | {
    kind: "mcp";
    server: string;
    tool: string;
} | {
    kind: "file-write";
    path: string;
    projectDir: string;
} | {
    kind: "other";
    tool: string;
};
/** redirect: a Comforge workflow does this; prohibited: an owner action; opaque: cannot check. */
export type RuleClass = "redirect" | "prohibited" | "opaque";
export interface Rule {
    code: string;
    class: RuleClass;
    guidance: string;
}
/** Stable reason codes. A code is never renamed or reused for another meaning. */
export declare const RULES: {
    readonly "git-push": {
        readonly class: "redirect";
        readonly guidance: "Push through Comforge instead: `comforge verify <TICKET>`, then `comforge publish <TICKET> --title …` (or `comforge deliver`). Run it without --execute first and read the plan; --execute needs the owner's authorization for the ticket. Local commits are unaffected.";
    };
    readonly "git-force-push": {
        readonly class: "prohibited";
        readonly guidance: "Force-pushing rewrites published history. It is an owner action and Comforge has no command for it; ask the owner.";
    };
    readonly "remote-ref-delete": {
        readonly class: "prohibited";
        readonly guidance: "Deleting a remote branch or tag is an owner action (`comforge cleanup` removes only what the lifecycle created, after a merge). Ask the owner.";
    };
    readonly "github-pr-write": {
        readonly class: "redirect";
        readonly guidance: "Create or update the pull request through `comforge publish <TICKET> --title …` or `comforge deliver` (plan first, --execute with the owner's authorization).";
    };
    readonly "github-comment": {
        readonly class: "redirect";
        readonly guidance: "A completion record goes through `comforge complete --result FILE`, an advisory review through `comforge review publish`. Any other comment is the owner's to post.";
    };
    readonly "github-issue-create": {
        readonly class: "redirect";
        readonly guidance: "A specification issue is published with `comforge spec publish <TICKET> …` (plan first). Other issues are the owner's to create.";
    };
    readonly "github-merge": {
        readonly class: "prohibited";
        readonly guidance: "Merging is an owner action; Comforge never merges. Ask the owner.";
    };
    readonly "github-review": {
        readonly class: "prohibited";
        readonly guidance: "Approving, requesting changes or submitting a native review is an owner action. For an advisory review comment use `comforge review publish`.";
    };
    readonly "github-close": {
        readonly class: "prohibited";
        readonly guidance: "Closing, reopening, locking, transferring or deleting an issue or pull request is an owner action. Ask the owner.";
    };
    readonly "github-release": {
        readonly class: "prohibited";
        readonly guidance: "Releases are an owner action. Ask the owner.";
    };
    readonly "github-admin": {
        readonly class: "prohibited";
        readonly guidance: "Repository settings, secrets, variables, workflows, rulesets and deploy keys are owner actions. Ask the owner.";
    };
    readonly "github-write": {
        readonly class: "prohibited";
        readonly guidance: "A direct GitHub write skips Comforge's authorization and write ledger, and no Comforge command does this one. Ask the owner.";
    };
    readonly "github-api-write": {
        readonly class: "redirect";
        readonly guidance: "A direct GitHub API write skips Comforge's authorization and write ledger. Use the Comforge command for it (`publish`, `deliver`, `complete`, `spec publish`, `review publish`, `artifacts attach`); otherwise ask the owner.";
    };
    readonly "package-publish": {
        readonly class: "prohibited";
        readonly guidance: "Publishing a package is an owner release action. Ask the owner.";
    };
    readonly "credential-exposure": {
        readonly class: "prohibited";
        readonly guidance: "Printing a GitHub credential would let any later command bypass this policy. Comforge commands read the configured credential themselves.";
    };
    readonly "hook-config-write": {
        readonly class: "prohibited";
        readonly guidance: "The agent settings that hold this policy are the owner's to change (`comforge agent hooks uninstall` is an owner command). Ask the owner.";
    };
    readonly "dispatch-control": {
        readonly class: "prohibited";
        readonly guidance: "Authorizing, starting, resuming, retrying, recovering, cancelling or feeding the local dispatcher is the owner's decision, made outside an agent session (`comforge dispatch status` and `inspect` stay readable). Ask the owner.";
    };
    readonly "mcp-unidentified-write": {
        readonly class: "opaque";
        readonly guidance: "This MCP tool looks like a pull request write on a server the policy does not know. If the server is GitHub, use the Comforge command for the write; the owner declares the server's identity in the hook configuration (`--github-server NAME`, or `--other-server NAME` for a server that is not GitHub).";
    };
    readonly "opaque-governed": {
        readonly class: "opaque";
        readonly guidance: "This command hides a Git or GitHub operation from the check (an inline script, a here-document, a variable used as a command, or quoting the checker cannot follow). Run the git or gh command directly so it can be checked, or use the Comforge command for it.";
    };
    readonly "tdd-implementation-before-red": {
        readonly class: "redirect";
        readonly guidance: "The initiative runs test-first (workflow.tdd): production code may change only after the cycle's failing tests are verified. Write the tests, run `comforge tdd red <TICKET>`, then implement. No cycle open: `comforge tdd begin <TICKET> --criterion ID --expect TEST`.";
    };
    readonly "tdd-protected-test-write": {
        readonly class: "redirect";
        readonly guidance: "Tests, fixtures and runner configuration are frozen once RED is verified (workflow.tdd.protectTests). Make the implementation pass them as they are; a changed requirement needs `comforge tdd reset <TICKET> --reason TEXT` with an owner-signed grant.";
    };
    readonly "tdd-policy-write": {
        readonly class: "prohibited";
        readonly guidance: "The TDD policy (comforge.config.json) and Comforge's local state are not writable while a test-first task is active. Policy changes are owner decisions merged to the base branch.";
    };
    readonly "tdd-phase-transition-denied": {
        readonly class: "redirect";
        readonly guidance: "No TDD cycle is open for this initiative, so tests have no baseline yet. Open one with `comforge tdd begin <TICKET> --criterion ID --expect TEST`, then write the failing tests.";
    };
    readonly "tdd-state-unavailable": {
        readonly class: "opaque";
        readonly guidance: "The initiative's TDD state could not be read, so this write cannot be checked against its phase and is blocked (fail-safe). Run `comforge tdd status <TICKET>` and `comforge doctor` to find the cause.";
    };
};
export type ReasonCode = keyof typeof RULES;
export interface Finding {
    code: ReasonCode;
    class: RuleClass;
    /** A fixed label of what matched (e.g. "git push"), never the command's own text. */
    matched: string;
}
export type Decision = {
    action: "pass";
    findings: [];
} | {
    action: "deny";
    code: ReasonCode;
    class: RuleClass;
    matched: string;
    findings: Finding[];
};
/** What the client is told: a deny in enforce mode, otherwise nothing. */
export type Outcome = {
    effect: "pass-through";
    decision: Decision;
} | {
    effect: "deny";
    decision: Extract<Decision, {
        action: "deny";
    }>;
    message: string;
} | {
    effect: "observe";
    decision: Decision;
};
/** The largest command line the adapter hands to the policy. */
export declare const MAX_COMMAND_BYTES: number;
/**
 * A shell command as the policy should read it when it runs in `dir`: a working directory inside
 * an agent configuration directory makes bare file names (`echo {} > hooks.json`) its files, so
 * the directory is made explicit, exactly as `cd DIR && command` would read.
 */
export declare function inDirectory(command: string, dir: string | undefined, projectDir: string): string;
/** The files an apply_patch-format patch adds, updates, deletes or moves to. */
export declare function patchTargets(patch: string): string[];
/**
 * The paths a command line writes, moves or removes, as written (relative or absolute), found by
 * the same parsing and write model the settings rule uses; `opaque` when part of the line could
 * not be read (an inline script, an unparsable or too deeply nested line). Best effort, never a
 * shell: a script file or an unmodelled program writes without being seen here.
 */
export declare function writeTargets(line: string): {
    targets: string[];
    opaque: boolean;
};
/**
 * MCP server identities the owner declares in the hook's own configuration: `github` servers are
 * judged as GitHub whatever their name; `other` servers are never judged as GitHub.
 */
export interface McpIdentities {
    github: readonly string[];
    other: readonly string[];
}
export declare const NO_IDENTITIES: McpIdentities;
/** Whether a server is judged as GitHub: declared other servers never, declared GitHub ones always. */
export declare function isGithubServer(server: string, ids?: McpIdentities): boolean;
export declare function evaluate(call: ToolCall, ids?: McpIdentities): Decision;
export declare function denialMessage(d: Extract<Decision, {
    action: "deny";
}>, mode: Mode): string;
export declare function decide(call: ToolCall, mode: Mode, ids?: McpIdentities): Outcome;
/** A short, non-reversible fingerprint of a call for local telemetry; never its text. */
export declare function fingerprint(call: ToolCall): {
    sha256: string;
    bytes: number;
};
