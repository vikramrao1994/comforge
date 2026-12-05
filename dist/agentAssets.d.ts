/**
 * Portable agent integration assets, compiled into the package so an install needs nothing
 * else. Each skill is small and task-shaped: a client lists only its name and description at
 * session start and loads the body when the task matches. Every skill says when NOT to use
 * Comforge, and none of them grants, authorizes or requires anything.
 */
export declare const AGENT_CLIENTS: readonly ["claude-code", "codex", "opencode"];
export type AgentClient = (typeof AGENT_CLIENTS)[number];
export interface Skill {
    name: string;
    description: string;
    body: string;
}
export declare const SKILLS: readonly Skill[];
export declare const skillFile: (s: Skill) => string;
export interface PinnedExecutable {
    command: string;
    version: string;
    /** How the version was established: the consumer record, or the install matching the pin. */
    verifiedBy: "consumer-verify" | "installed-version";
}
/**
 * The MCP server a generated configuration may start: the project's own installed
 * `@comforge/mcp`, declared at an exact version, installed at that version, and passing
 * `comforge consumer verify` when the project keeps a consumer record. Anything else is refused
 * with what to run, before any file is written.
 */
export declare function pinnedMcpExecutable(root: string): PinnedExecutable;
export interface AgentInstallPlan {
    schema: "comforge-agent-install/v1";
    client: AgentClient;
    written: boolean;
    files: {
        path: string;
        action: "create" | "replace" | "unchanged";
        bytes: number;
    }[];
    mcp: {
        path: string;
        action: "create" | "merge" | "unchanged";
        server: Record<string, unknown>;
        executable: PinnedExecutable;
    } | null;
    startupChars: {
        skillListing: number;
        note: string;
    };
    next: string[];
}
/** Where each client discovers project skills (the one directory Comforge writes). */
export declare const SKILL_DIRS: Record<AgentClient, string>;
/** JSON with comments and trailing commas, as OpenCode reads it, reduced to JSON. */
export declare function stripJsonc(text: string): {
    json: string;
    comments: boolean;
};
/**
 * Plans, and with `write` performs, a client's integration: the task-shaped skills in the
 * client's skill directory, and with `mcp` a `comforge` server entry in its project MCP
 * configuration (`.mcp.json`, `.codex/config.toml`, or OpenCode's `opencode.json`). An existing
 * file that differs is replaced only with `force`; another server entry is never touched, and
 * nothing outside the repository is written.
 */
export declare function agentInstall(root: string, o: {
    client: AgentClient;
    write: boolean;
    force: boolean;
    mcp: boolean;
    toolset?: string;
    offline?: boolean;
}): AgentInstallPlan;
