import { type AuditOptions } from "../audit/engine.ts";
import type { Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * `comforge audit`: repository health audits (issue #216). Every action but `run` and `cancel`
 * only reads (a plan and a run are recorded in the user's own state directory). Nothing here
 * writes the repository or GitHub, and a result authorizes nothing.
 */
export declare const AUDIT_ACTIONS: readonly ["plan", "run", "status", "list", "report", "compare", "cancel", "events", "draft", "handoff"];
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export declare const AUDIT_ACTION_FLAGS: Readonly<Record<AuditAction, readonly string[]>>;
/** Every action takes these: the configuration the dispatcher uses, and the key to check. */
export declare const AUDIT_COMMON_FLAGS: readonly ["--config", "--repository"];
export interface AuditCommandOptions {
    action: AuditAction;
    config?: string;
    repository?: string;
    scopes?: string[];
    ref?: string;
    mode?: string;
    model?: string;
    effort?: string;
    planId?: string;
    runId?: string;
    from?: string;
    to?: string;
    limit?: number;
    since?: string;
    format?: string;
    findings?: string[];
    client?: string;
    execute?: boolean;
}
export declare function audit(rt: Runtime, o: AuditCommandOptions, engine?: AuditOptions): Promise<CommandResult>;
/** Human output; `--json` prints the records themselves. */
export declare function renderAudit(result: Record<string, unknown>): string;
