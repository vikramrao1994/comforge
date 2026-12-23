/**
 * The read broker of a deep audit: three tools over one snapshot directory and nothing else. It is
 * the only tool source the audit agent has, so what is not here (a shell, a write, the network,
 * the repository, another path) does not exist for it. Every answer is bounded and secret-like
 * values are masked. Paths are checked as text and again after links are resolved.
 */
export declare const BROKER_SERVER = "snapshot";
export declare const BROKER_TOOLS: readonly ["list_files", "read_file", "search_text"];
export declare function createBroker(directory: string): {
    handle: (message: unknown) => Record<string, unknown> | null;
};
