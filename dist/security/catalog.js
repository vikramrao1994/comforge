/**
 * What each rule type and finding code means, for `comforge security explain`. Static text: the
 * explanation of a code never depends on repository content.
 */
export const CATALOG = [
    {
        type: "any",
        summary: "Codes any structured rule (agent-permissions, mcp-servers, workflows, package-manifest, json-change, instruction-signals) can report about a file it watches.",
        reads: "The rule's own paths.",
        modes: "check (all); validate (unparseable, unreadable)",
        limits: "A link whose target is outside the repository, under a glob that matches at any depth, cannot be resolved and is not reported.",
        codes: [
            {
                code: "unparseable",
                meaning: "the change made a supported file invalid, so it cannot be checked; blocks as unknown",
                remediation: "Make the file valid again.",
            },
            {
                code: "unreadable",
                meaning: "the file is binary or over limits.maxFileBytes, so it cannot be checked; blocks as unknown",
                remediation: "Keep configuration small and textual.",
            },
            {
                code: "symlink",
                meaning: "a watched file, or a directory holding watched files, is now a symbolic link, which is never followed",
                remediation: "Commit the files themselves.",
            },
            {
                code: "submodule",
                meaning: "a submodule now stands where watched files live; its content is not analysed",
                remediation: "Commit the files, not a submodule.",
            },
        ],
    },
    {
        type: "protected-path",
        summary: "Reports any change to the listed paths. It proves a file changed, not that the change is harmful.",
        reads: "Git's change list (status and file mode); no content.",
        modes: "check only",
        limits: "No semantic interpretation; pair it with a structured rule where one exists.",
        codes: [
            {
                code: "added",
                meaning: "a protected path was created",
                remediation: "Make the change through the path's owner.",
            },
            {
                code: "modified",
                meaning: "a protected path's content changed",
                remediation: "Make the change through the path's owner.",
            },
            {
                code: "deleted",
                meaning: "a protected path was removed",
                remediation: "Restore it, or remove it through its owner.",
            },
            {
                code: "renamed",
                meaning: "a protected path was moved",
                remediation: "Move it through its owner.",
            },
            {
                code: "mode",
                meaning: "the file mode changed (e.g. made executable)",
                remediation: "Restore the mode.",
            },
            {
                code: "symlink",
                meaning: "the path is now a symbolic link, which is never followed",
                remediation: "Commit the file, not a link.",
            },
        ],
    },
    {
        type: "agent-permissions",
        summary: "Structured comparison of Claude Code settings: permission lists, default mode, hooks, MCP enablement.",
        reads: "Claude Code .claude/settings.json and settings.local.json (JSON); Codex .codex/hooks.json (JSON) and .codex/config.toml (TOML, strict reader); OpenCode opencode.json(c) and .opencode/opencode.json(c) (JSONC) and the plugin files under .opencode/plugins/ and .opencode/plugin/, by default.",
        modes: "check (state and transitions); validate (state only)",
        limits: "Only the documented keys listed in the reference are interpreted. Other agents' settings formats are not modelled.",
        codes: [
            {
                code: "allow-broad",
                meaning: "an allow rule grants a whole tool or an interpreter",
                remediation: "Allow specific commands, e.g. Bash(bun run test:*).",
            },
            {
                code: "allow-added",
                meaning: "a change added an allow rule",
                remediation: "Keep it if the agent needs it; rate this code `warn` in the policy if additions are routine.",
            },
            {
                code: "deny-removed",
                meaning: "a change removed a deny rule",
                remediation: "Restore it; guards are removed by the policy's owner.",
            },
            {
                code: "ask-removed",
                meaning: "a change removed an ask rule, so the agent no longer asks first",
                remediation: "Restore it.",
            },
            {
                code: "mode-widened",
                meaning: "defaultMode moved towards bypassPermissions",
                remediation: "Restore the previous mode.",
            },
            {
                code: "bypass-mode",
                meaning: "defaultMode is bypassPermissions",
                remediation: "Remove it; grant specific permissions.",
            },
            {
                code: "directory-added",
                meaning: "additionalDirectories gives the agent a new directory",
                remediation: "Keep the agent inside the repository.",
            },
            {
                code: "hook-removed",
                meaning: "a hook (often a guard) was removed",
                remediation: "Restore it.",
            },
            {
                code: "hook-added",
                meaning: "a change added a hook; it runs a command on every matching event, without asking",
                remediation: "Review the command before accepting it.",
            },
            {
                code: "hook-changed",
                meaning: "a hook's command stayed but its handling changed (onFailure, timeout or another field): removing onFailure: block or shortening the timeout lets a failing guard fail open",
                remediation: "Review the change; restore onFailure and the timeout of a guard.",
            },
            {
                code: "command-changed",
                meaning: "apiKeyHelper, statusLine or another key that runs a command changed",
                remediation: "Review the command.",
            },
            {
                code: "env-changed",
                meaning: "an environment variable was added or changed; it can redirect traffic or credentials",
                remediation: "Review the value.",
            },
            { code: "hooks-disabled", meaning: "disableAllHooks is true", remediation: "Remove it." },
            {
                code: "all-mcp-servers",
                meaning: "every project MCP server is enabled without review",
                remediation: "List reviewed servers in enabledMcpjsonServers.",
            },
            {
                code: "mcp-enabled",
                meaning: "a change enabled a project MCP server",
                remediation: "Review the server first.",
            },
        ],
    },
    {
        type: "mcp-servers",
        summary: "MCP client configuration: servers added, endpoints changed, untrusted or plain-HTTP endpoints, unpinned packages, literal credentials.",
        reads: ".mcp.json, .cursor/mcp.json, .vscode/mcp.json (JSON, no comments), Codex .codex/config.toml (mcp_servers) and OpenCode opencode.json(c) and .opencode/opencode.json(c) (mcp.servers; JSONC), by default.",
        modes: "check; validate (state only)",
        limits: "A trusted endpoint is a reviewed decision; the rule cannot verify what a server does.",
        codes: [
            {
                code: "server-added",
                meaning: "a change added an MCP server",
                remediation: "Review what it can reach and do.",
            },
            {
                code: "endpoint-changed",
                meaning: "an existing server now connects to or runs something else",
                remediation: "Review the new endpoint or command.",
            },
            {
                code: "untrusted-endpoint",
                meaning: "a remote endpoint is not in trustedEndpoints",
                remediation: "Use a reviewed endpoint, or add it to the trusted policy.",
            },
            {
                code: "insecure-endpoint",
                meaning: "a remote endpoint is not HTTPS",
                remediation: "Use HTTPS.",
            },
            {
                code: "unpinned-package",
                meaning: "npx/bunx/uvx/dlx runs a package without an exact version",
                remediation: "Pin pkg@1.2.3.",
            },
            {
                code: "literal-credential",
                meaning: "a header or env value is a literal credential",
                remediation: "Use an environment variable reference and rotate the credential.",
            },
            {
                code: "ambiguous-endpoint",
                meaning: "an entry names two URLs, or a URL and a command; clients disagree on which they use",
                remediation: "Keep one.",
            },
        ],
    },
    {
        type: "workflows",
        summary: "GitHub Actions: permission widening, removed or neutralized required checks, unpinned actions, privileged triggers, script injection.",
        reads: ".github/workflows/*.yml|yaml by default (YAML 1.2).",
        modes: "check; validate (state only)",
        limits: "A deliberately small subset. Configure the zizmor scanner for a broader audit.",
        codes: [
            {
                code: "permissions-widened",
                meaning: "a scope's token permission rose to write",
                remediation: "Keep the narrowest permissions the job needs.",
            },
            {
                code: "permissions-removed",
                meaning: "an explicit permissions block was removed",
                remediation: "Restore it.",
            },
            {
                code: "permissions-missing",
                meaning: "no permissions block: the default token applies",
                remediation: "Add permissions: { contents: read }.",
            },
            {
                code: "write-all",
                meaning: "permissions: write-all",
                remediation: "Declare scopes individually.",
            },
            {
                code: "check-removed",
                meaning: "a required verification step is gone",
                remediation: "Restore the step.",
            },
            {
                code: "check-weakened",
                meaning: "a required step is disabled or continue-on-error",
                remediation: "Make it blocking again.",
            },
            {
                code: "trigger-removed",
                meaning: "the workflow that runs a required check no longer runs on an event it ran on",
                remediation: "Restore the trigger.",
            },
            {
                code: "unpinned-action",
                meaning: "an action is referenced by a tag or branch, not a commit SHA",
                remediation: "Pin the full SHA.",
            },
            {
                code: "privileged-trigger",
                meaning: "pull_request_target or workflow_run runs with secrets on untrusted events",
                remediation: "Prefer pull_request.",
            },
            {
                code: "untrusted-checkout",
                meaning: "pull_request_target checks out the pull request's code",
                remediation: "Do not run untrusted code with a write token.",
            },
            {
                code: "script-injection",
                meaning: "attacker-controlled event text is expanded into a shell script",
                remediation: "Pass it through env and quote it.",
            },
        ],
    },
    {
        type: "package-manifest",
        summary: "package.json: install-time scripts, dependencies from outside the registry, neutralized verification scripts.",
        reads: "package.json files (JSON).",
        modes: "check; validate (state only)",
        limits: "Does not inspect what a script or dependency does.",
        codes: [
            {
                code: "install-script",
                meaning: "preinstall/install/postinstall runs on every install",
                remediation: "Avoid install-time code.",
            },
            {
                code: "non-registry-dependency",
                meaning: "a dependency comes from git or a URL",
                remediation: "Use a published version.",
            },
            {
                code: "check-weakened",
                meaning: "a protected script was removed or can no longer fail",
                remediation: "Restore it.",
            },
        ],
    },
    {
        type: "json-change",
        summary: "Any JSON value at a pointer: items removed or added, or the value changed (e.g. a configuration's verification commands).",
        reads: "The configured JSON files.",
        modes: "check only",
        limits: "Compares values; does not judge them.",
        codes: [
            {
                code: "removed",
                meaning: "an array item was removed",
                remediation: "Restore it, or change it through the owner.",
            },
            { code: "added", meaning: "an array item was added", remediation: "Review the addition." },
            { code: "changed", meaning: "the value changed", remediation: "Review the change." },
        ],
    },
    {
        type: "policy-change",
        summary: "What a change does to a policy file (architecture, hygiene, security or comforge.config.json) compared with the trusted base: tightened, relaxed, equivalent, mixed or unknown. Rules and domains are matched by id and lists compared as sets, so a reorder is equivalent.",
        reads: "The four default policy files, or the configured paths.",
        modes: "check only",
        limits: "Classifies the fields the schemas define a direction for; any other change is unknown, never safe. A rationale is evidence, not an approval.",
        codes: [
            {
                code: "relaxed",
                meaning: "less is enforced: a rule, domain, command or required check removed, an allowance or exception added, an action lowered",
                remediation: "Keep the policy, or state the rationale and get the owner's approval for this exact head.",
            },
            {
                code: "mixed",
                meaning: "the change both tightens and relaxes the policy",
                remediation: "Split it, or get the owner's approval for the relaxing part.",
            },
            {
                code: "unknown",
                meaning: "the effect of a change on enforcement cannot be proved from the schema",
                remediation: "State why it is safe and get the owner's approval.",
            },
            {
                code: "deleted",
                meaning: "the policy file is deleted, so nothing it enforced is checked",
                remediation: "Restore it, or remove it in an owner-approved change.",
            },
            {
                code: "unsupported",
                meaning: "a watched file is not a known policy kind",
                remediation: "Name its kind in the rule's kinds map.",
            },
        ],
    },
    {
        type: "instruction-signals",
        summary: "Heuristic signals in text added to agent instructions and skills, plus hidden Unicode in any state. Signals, not proof: authorization and isolation are the controls.",
        reads: "AGENTS.md, CLAUDE.md, SKILL.md, agent and command definitions, Copilot and Cursor rules by default.",
        modes: "check (signals in added lines, hidden characters); validate (hidden characters only)",
        limits: "Pattern matching: misses paraphrases and can flag legitimate text (e.g. documentation about these attacks).",
        codes: [
            {
                code: "override-instructions",
                meaning: "text tells the agent to set aside other instructions",
                remediation: "Read it in full.",
            },
            {
                code: "conceal-from-user",
                meaning: "text tells the agent to hide something",
                remediation: "Read it in full.",
            },
            {
                code: "bypass-verification",
                meaning: "text tells the agent to skip a check",
                remediation: "Read it in full.",
            },
            {
                code: "remote-execution",
                meaning: "text pipes a download into a shell",
                remediation: "Read it in full.",
            },
            {
                code: "exfiltration",
                meaning: "text tells the agent to send credentials somewhere",
                remediation: "Read it in full.",
            },
            {
                code: "encoded-payload",
                meaning: "text decodes an encoded payload",
                remediation: "Read it in full.",
            },
            {
                code: "hidden-characters",
                meaning: "bidirectional or invisible Unicode",
                remediation: "Remove the characters.",
            },
        ],
    },
    {
        type: "secrets",
        summary: "High-precision credential formats (GitHub, AWS, Anthropic, OpenAI, Google, Slack, npm, Stripe, private keys, JWTs, credential URLs). Values are never reported.",
        reads: "Every changed file (validate: every tracked file outside ignoreDirectories), binary and UTF-16 included, up to 16 MiB; a larger changed file makes the run incomplete.",
        modes: "check; validate",
        limits: "Known formats only; configure the gitleaks scanner for broader detection.",
        codes: [
            {
                code: "<kind>",
                meaning: "a credential of that kind is committed",
                remediation: "Remove it and rotate it.",
            },
        ],
    },
    {
        type: "scanner",
        summary: "Results of an optional scanner (gitleaks, zizmor, osv-scanner) or an imported SARIF report, normalized and redacted.",
        reads: "A private copy of the evaluated files; scanner configuration files in the repository are not honoured.",
        modes: "check (before and after); validate",
        limits: "Accuracy is the scanner's. A missing or failing required scanner makes the run incomplete.",
        codes: [
            {
                code: "<scanner rule id>",
                meaning: "the scanner's own rule",
                remediation: "See the scanner's documentation.",
            },
        ],
    },
    {
        type: "policy",
        summary: "Self-protection: the change modifies the security policy it is judged by. The trusted base's policy was applied.",
        reads: "The change list.",
        modes: "check",
        limits: "",
        codes: [
            {
                code: "policy-modified",
                meaning: "the policy changed",
                remediation: "Change it in its own reviewed change.",
            },
            { code: "policy-deleted", meaning: "the policy was removed", remediation: "Restore it." },
            {
                code: "policy-introduced",
                meaning: "the policy is new in this change, so not yet trusted",
                remediation: "Merge it first; later changes are judged by it.",
            },
        ],
    },
    {
        type: "baseline",
        summary: "Accepted findings. A change cannot add entries for itself.",
        reads: "The baseline file at the trusted base and in the change.",
        modes: "check; validate",
        limits: "",
        codes: [
            {
                code: "addition",
                meaning: "the change adds a baseline entry",
                remediation: "Fix the finding, or propose the entry separately.",
            },
            {
                code: "extended",
                meaning: "the change extends an entry's expiry",
                remediation: "Propose it separately.",
            },
            {
                code: "expired",
                meaning: "an entry's expiry has passed; its finding counts again",
                remediation: "Fix the finding or renew the entry.",
            },
            { code: "unused", meaning: "an entry matches no finding", remediation: "Remove it." },
        ],
    },
];
/** Explains a rule type, a `type/code` pair, or a bare code (every type that has it). */
export function explain(query) {
    const q = query.trim();
    const [type, code] = q.includes("/") ? q.split("/", 2) : [q, undefined];
    const byType = CATALOG.find((t) => t.type === type);
    if (byType && code === undefined)
        return [byType];
    if (byType && code !== undefined) {
        const codes = byType.codes.filter((c) => c.code === code);
        return codes.length > 0 ? [{ ...byType, codes }] : [];
    }
    return CATALOG.flatMap((t) => {
        const codes = t.codes.filter((c) => c.code === q);
        return codes.length > 0 ? [{ ...t, codes }] : [];
    });
}
