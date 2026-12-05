import type { SecurityRule } from "../policy.ts";
import { type RuleType } from "./types.ts";
type Rule = Extract<SecurityRule, {
    type: "agent-permissions";
}>;
export declare const agentPermissions: RuleType<Rule>;
export {};
