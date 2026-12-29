import type { Domain } from "./policy.ts";
/** The domain owning a path: the longest root that is the path itself or a directory above it. */
export declare function domainOf(path: string, domains: readonly Domain[]): Domain | undefined;
