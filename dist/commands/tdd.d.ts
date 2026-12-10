import { type CommandContext } from "../context.ts";
import { type CommandResult } from "./lifecycle.ts";
type Ctx = CommandContext;
export declare function tddStatus(ctx: Ctx, options: {
    id: string;
}): Promise<CommandResult>;
export declare function tddBegin(ctx: Ctx, options: {
    id: string;
    criterion: string;
    expect: string[];
    allowMissing?: boolean;
    acceptDirty?: boolean;
    reason?: string;
    grantFile?: string;
}): Promise<CommandResult>;
export declare function tddRed(ctx: Ctx, options: {
    id: string;
}): Promise<CommandResult>;
export declare function tddGreen(ctx: Ctx, options: {
    id: string;
}): Promise<CommandResult>;
export declare function tddRefactor(ctx: Ctx, options: {
    id: string;
    noOp?: boolean;
}): Promise<CommandResult>;
/**
 * Closes the open cycle as `reset` and reopens its criterion. The new cycle keeps the old cycle's
 * production baseline: production written meanwhile is still implementation before RED, so a
 * reset can never relabel it. Discarding a cycle with no accepted evidence needs no authority;
 * discarding verified evidence needs an owner grant.
 */
export declare function tddReset(ctx: Ctx, options: {
    id: string;
    reason: string;
    grantFile?: string;
}): Promise<CommandResult>;
/**
 * An audited applicability exception: for the open cycle (behaviour that already exists, a
 * criterion that cannot be tested), or for the initiative when no cycle is open. It records the
 * production files it excuses, as they are now; a later change to them is not excused.
 */
export declare function tddException(ctx: Ctx, options: {
    id: string;
    reason: string;
    grantFile?: string;
}): Promise<CommandResult>;
export declare const TDD_ACTIONS: readonly ["status", "begin", "red", "green", "refactor", "reset", "exception"];
export type TddAction = (typeof TDD_ACTIONS)[number];
export interface TddOptions {
    action: TddAction;
    id: string;
    criterion?: string;
    expect?: string[];
    allowMissing?: boolean;
    acceptDirty?: boolean;
    noOp?: boolean;
    reason?: string;
    /** An owner-signed tdd-exception grant: --accept-dirty, a verified-cycle reset, an exception. */
    grantFile?: string;
}
/** `comforge tdd <action> <initiative>`: one entry point for the CLI, the services and MCP. */
export declare function tdd(ctx: Ctx, options: TddOptions): Promise<CommandResult>;
export {};
