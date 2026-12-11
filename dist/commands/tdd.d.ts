import { type CommandContext } from "../context.ts";
import type { Tristate } from "../tdd/recommend.ts";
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
 *
 * A reset of a cycle with no accepted evidence may also correct what the reopened cycle expects
 * (`expect`, `allowMissing`; omitted keeps the old value, an explicit empty list or `false` is a
 * change). A verified cycle's expectations are what its evidence proved: correcting them in the
 * same reset is refused, never ignored.
 */
export declare function tddReset(ctx: Ctx, options: {
    id: string;
    reason: string;
    grantFile?: string;
    expect?: string[];
    allowMissing?: boolean;
}): Promise<CommandResult>;
/**
 * Abandons the open cycle when it holds no accepted evidence: a cycle begun by mistake (for
 * behaviour that already exists, a wrong criterion). Needs no authority, because it discards
 * nothing verified, and grants nothing: the cycle is closed as `abandoned` with its history, it
 * verifies no criterion, covers no production change and leaves the production baseline and every
 * earlier cycle's protected tests as they were. Production changed since its baseline stays
 * uncovered, so a later `begin` or `verify` still asks for a cycle (or an owner's exception).
 * A cycle with accepted evidence is refused: discarding verified evidence is a reset with an
 * owner grant.
 */
export declare function tddAbandon(ctx: Ctx, options: {
    id: string;
    reason: string;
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
export declare const TDD_ACTIONS: readonly ["status", "begin", "red", "green", "refactor", "reset", "exception", "recommend"];
export type TddAction = (typeof TDD_ACTIONS)[number];
export interface TddOptions {
    action: TddAction;
    id: string;
    criterion?: string;
    /** begin; reset of an unverified cycle (omitted keeps the old expectations, [] is a change). */
    expect?: string[];
    /** begin; reset of an unverified cycle (omitted keeps the old value, false is a change). */
    allowMissing?: boolean;
    acceptDirty?: boolean;
    noOp?: boolean;
    /** reset: close an unverified cycle as abandoned instead of reopening its criterion. */
    abandon?: boolean;
    reason?: string;
    /** An owner-signed tdd-exception grant: --accept-dirty, a verified-cycle reset, an exception. */
    grantFile?: string;
    /** recommend: the published specification to bind the advice to, and its expected digest. */
    issue?: number;
    expectDigest?: string;
    /** recommend: the declared (untrusted) classification of the task. */
    taskType?: string;
    deterministic?: Tristate;
    meaningfulRed?: Tristate;
    mixedScope?: Tristate;
}
/** `comforge tdd <action> <initiative>`: one entry point for the CLI, the services and MCP. */
export declare function tdd(ctx: Ctx, options: TddOptions): Promise<CommandResult>;
export {};
