/**
 * `comforge tdd recommend <ticket>`: advisory. Reads the trusted base (as every policy read
 * does), local state, and with `--issue` the published specification; writes nothing: no state,
 * no checkout, no kept specification copy, no grant, no GitHub write, and no model call. The
 * owner still chooses the mode with `start --tdd`.
 */
import type { CommandContext } from "../context.ts";
import { type Classification } from "../tdd/recommend.ts";
import { type CommandResult } from "./lifecycle.ts";
export declare function tddRecommend(ctx: CommandContext, options: {
    id: string;
    issue?: number;
    expectDigest?: string;
    classification: Classification;
}): Promise<CommandResult>;
