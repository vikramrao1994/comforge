import { type Containment } from "./containment.ts";
import type { Limits, Reason } from "./contracts.ts";
export interface Run {
    /** Null when the engine ended by itself with status 0. */
    readonly stopped: Extract<Reason, "timeout" | "memory-limit" | "output-limit" | "input-limit" | "cancelled" | "engine-missing" | "engine-changed" | "engine-crashed"> | null;
    readonly detail: string;
    readonly stdout: string;
    /** False when it ended before a process was made. */
    readonly started?: false;
    /** How long the process lived. */
    readonly elapsedMs?: number;
    /** The most memory that was seen of it and all it started; null when it ended before the first look. */
    readonly peakMiB?: number | null;
}
export declare function runEngine(engine: {
    readonly path: string;
    readonly sha256: string;
}, input: string, limits: Limits, signal?: AbortSignal, how?: Containment): Promise<Run>;
/** Removes every private copy; a later run makes a new one. */
export declare function removeStages(): void;
