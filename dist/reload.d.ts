import type { DispatchConfig } from "./config.ts";
export declare function restartPaths(running: DispatchConfig, next: DispatchConfig, knownAgents: (id: string) => boolean): string[];
