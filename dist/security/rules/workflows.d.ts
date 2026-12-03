import type { SecurityRule } from "../policy.ts";
import { type RuleType } from "./types.ts";
type Rule = Extract<SecurityRule, {
    type: "workflows";
}>;
export declare const workflows: RuleType<Rule>;
export {};
