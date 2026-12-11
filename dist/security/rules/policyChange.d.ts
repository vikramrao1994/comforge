/**
 * `policy-change`: classifies what a change does to a policy file against the trusted base
 * (tightened, relaxed, equivalent, mixed or unknown; see `policyDiff.ts`). A relaxed, mixed or
 * unknown change is a finding at the rule's action. A rationale is evidence for the reviewer, not
 * an approval: accepting the finding is the owner's decision (an owner grant with
 * `accept-validation-changes` at `comforge verify`, or the repository's review path).
 */
import type { SecurityRule } from "../policy.ts";
import { type RuleType } from "./types.ts";
type PolicyRule = Extract<SecurityRule, {
    type: "policy-change";
}>;
export declare const policyChange: RuleType<PolicyRule>;
export {};
