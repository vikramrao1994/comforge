import type { Availability } from "../intent.ts";
import { type Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * `comforge orient --task TEXT`: what an agent needs before it starts, in one bounded read. It joins
 * what is already there (the routing manifest, task intent, committed decisions, a ticket's local
 * state, the trusted configuration) and starts nothing. Local only: no network, no model.
 */
export interface OrientOptions {
    task: string;
    surface?: "cli" | "mcp";
    /** What an embedding server knows of its own listing (see `sessionAvailability`). */
    known?: Availability;
    /** The search to use; default: this repository's own index. Null: none here. */
    search?: ((query: string, ticket: string | undefined) => Promise<unknown>) | null;
    resolvable?: (specifier: string) => boolean;
    limit?: number;
}
export declare const MAX_TASK = 2000;
export declare function orient(rt: Runtime, options: OrientOptions): Promise<CommandResult>;
