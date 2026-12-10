import { type TddState } from "../tdd/policy.ts";
import { type Finding, type ReasonCode, type ToolCall } from "./policy.ts";
export type TddLookup = {
    kind: "none";
} | {
    kind: "active";
    initiative: string;
    checkout: string;
    stateDir: string;
    state: TddState;
} | {
    kind: "unavailable";
    stateDir: string;
    why: string;
};
/**
 * The primary checkout an initiative checkout was cloned from: `start` records it in the clone's
 * own Git configuration (`comforge.primaryCheckout`), read here from the file without running git.
 */
export declare function primaryCheckoutFrom(root: string): string | null;
/** The TDD state governing the checkout that holds `projectDir`, if any. */
export declare function lookupTdd(projectDir: string): TddLookup;
/**
 * What the current cycle says about one call. Writes outside the checkout are not the policy's,
 * except to Comforge's own state. An opaque shell line is not denied: running tests and scripts
 * must stay possible, and what such a line writes is detected by digest at the next transition.
 */
export declare function tddFindings(call: ToolCall, projectDir: string, lookup: TddLookup): Finding[];
/** The denial message for a TDD finding: the rule's guidance and the cycle's next action. */
export declare function tddMessage(code: ReasonCode, matched: string, lookup: TddLookup): string;
