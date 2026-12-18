import type { LifecycleFact } from "@comforge/dispatch";
import type { InitiativeRecord } from "./state.ts";
/** Every attempt's facts, earliest attempt first; the current attempt last. */
export declare function lifecycleFacts(record: InitiativeRecord): {
    attempt: number;
    facts: LifecycleFact[];
}[];
