import { type CommandContext } from "../context.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * `comforge report`: machine facts in, an evidence-bound report out.
 *
 *   observe   the candidate's facts, from the lifecycle's own records and git (never typed)
 *   generate  a Markdown skeleton and its JSON twin from those facts; narrative is left blank
 *   manifest  SHA-256 of the report and its artifacts, bound to the observed candidate
 *   verify    committed bytes equal the manifest, machine regions equal the observations,
 *             every required section is written, and the code has not moved since
 *
 * Local file writes only, inside the initiative's checkout. Nothing here publishes, and a
 * report that verifies is not an approval: `deliver` remains a separate, authorized step.
 */
export declare const REPORT_ACTIONS: readonly ["observe", "generate", "manifest", "verify"];
export type ReportAction = (typeof REPORT_ACTIONS)[number];
export interface ReportOptions {
    action: ReportAction;
    id?: string;
    /** generate, verify: the issue type whose sections the report must fill. */
    type?: string;
    /** generate: the report's title. */
    title?: string;
    /** Repository-relative overrides of the default layout. */
    report?: string;
    dir?: string;
    /** verify: a manifest path, to verify any manifest (either version) without an initiative. */
    manifest?: string;
    /** verify --manifest: the commit whose blobs are compared; default the manifest's last commit. */
    commit?: string;
}
export declare function report(ctx: CommandContext, options: ReportOptions): Promise<CommandResult>;
