/**
 * `agent-permissions`: Claude Code settings (`.claude/settings.json` and its local variant).
 *
 * Structured comparison of the documented keys: `permissions.allow|deny|ask`, `defaultMode`,
 * `additionalDirectories`, `hooks` (added and removed: a hook runs a command), `disableAllHooks`,
 * `enableAllProjectMcpServers`, `enabledMcpjsonServers`, and the keys that run a command or move
 * the agent's traffic: `apiKeyHelper`, `statusLine`, `awsAuthRefresh`, `awsCredentialExport`,
 * `otelHeadersHelper` and `env`. Keys this rule does not model are not interpreted; a change to them is
 * only visible to a `protected-path` rule. Other agents' settings formats are not modelled.
 */
import type { SecurityRule } from "../policy.ts";
import { type RuleType } from "./types.ts";
type Rule = Extract<SecurityRule, {
    type: "agent-permissions";
}>;
export declare const agentPermissions: RuleType<Rule>;
export {};
