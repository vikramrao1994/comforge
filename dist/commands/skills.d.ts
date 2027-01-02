import { type AgentClient } from "../agentAssets.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * `comforge agent skills status|update|uninstall`: the installed skills against this version's. A
 * skill nobody edited can be updated or removed; an edited one is the owner's, and only a decision
 * that names it changes it. A preview unless `--write`.
 */
export declare const SKILL_ACTIONS: readonly ["status", "update", "uninstall"];
export type SkillAction = (typeof SKILL_ACTIONS)[number];
export declare function agentSkills(root: string, o: {
    action: SkillAction;
    client: AgentClient;
    write: boolean;
    keep: readonly string[];
    merge: readonly string[];
    replace: readonly string[];
}): CommandResult;
