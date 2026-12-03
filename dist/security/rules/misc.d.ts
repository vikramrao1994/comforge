/**
 * The smaller rule types: `package-manifest`, `json-change`, `instruction-signals` and `secrets`.
 * (`protected-path` needs the change's status and modes, so the engine evaluates it.)
 */
import type { SecurityRule } from "../policy.ts";
import { type RuleType, Unparseable } from "./types.ts";
type ManifestRule = Extract<SecurityRule, {
    type: "package-manifest";
}>;
export declare const packageManifest: RuleType<ManifestRule>;
type JsonRule = Extract<SecurityRule, {
    type: "json-change";
}>;
export declare const jsonChange: RuleType<JsonRule>;
type InstructionRule = Extract<SecurityRule, {
    type: "instruction-signals";
}>;
export declare const instructionSignals: RuleType<InstructionRule>;
type SecretsRule = Extract<SecurityRule, {
    type: "secrets";
}>;
export declare const secrets: RuleType<SecretsRule>;
export { Unparseable };
